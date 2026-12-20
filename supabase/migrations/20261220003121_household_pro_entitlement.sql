-- Spec 5 (#29), S5-T1: Household Pro entitlement and offer.
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: Household Pro entitlement").
--
-- Pro belongs to a real Household, never to an Account or the Payer. Current
-- membership decides who can use it: a new Member inherits it, a Former Member
-- loses it with the rest of their access, and it survives the Payer leaving,
-- archive and restore. Every paid action checks active membership, the
-- Household's state and the entitlement here, in the database; nothing the
-- browser sends can unlock it.
--
-- - household_entitlements: one row per Household. Only trusted code writes it
--   (the checkout ticket's finalization, or the test fixture with the secret
--   key). There is no revocation path: no refunds, and expense corrections or
--   Settlements never touch it.
-- - Demo households never hold an entitlement row (a trigger refuses one), but
--   count as Pro for feature access so the Demo can explore every Pro feature.
--   Its simulated checkout (S5-T11) keeps its own Demo-only state.
-- - private.act_as_pro(p_actor): the gate for paid writes (lock, archived,
--   entitlement). private.require_pro_reader(p_household): the gate for paid
--   reads, which stay open in an archived Household (its history is preserved).
-- - private.pro_checkout_status(p_household): whether checkout may start;
--   only an active real INR Household without Pro may. Currency is never
--   converted or changed to allow it.

-- ---------------------------------------------------------------------------
-- The entitlement
-- ---------------------------------------------------------------------------

create table public.household_entitlements (
  household_id uuid primary key references public.households (id) on delete cascade,
  product text not null default 'household_pro' check (product = 'household_pro'),
  -- 'purchase': a verified, finalized purchase (S5-T4 links purchase_id).
  -- 'test_fixture': granted by tests with the secret key (tests/helpers/pro.ts).
  source text not null check (source in ('purchase', 'test_fixture')),
  purchase_id uuid,
  granted_at timestamptz not null default now()
);

comment on table public.household_entitlements is
  'Household Pro: one row per real Household that has it. Written only by trusted code; never by users.';

alter table public.household_entitlements enable row level security;
revoke insert, update, delete, truncate on public.household_entitlements from anon, authenticated;

create policy household_entitlements_select on public.household_entitlements
  for select to authenticated using (public.can_see_household(household_id));

-- A Demo household never holds a real entitlement.
create function private.entitlement_real_household()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.households where id = new.household_id and is_demo) then
    raise exception 'demo_household';
  end if;
  return new;
end;
$$;

create trigger household_entitlements_real_only
  before insert or update on public.household_entitlements
  for each row execute function private.entitlement_real_household();

-- Whether a Household is a Demo never changes, so a real Household's Pro can't
-- become a Demo's (or the reverse).
create function private.households_demo_fixed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_demo is distinct from old.is_demo then
    raise exception 'demo_fixed';
  end if;
  return new;
end;
$$;

create trigger households_demo_fixed
  before update of is_demo on public.households
  for each row execute function private.households_demo_fixed();

-- Members see an upgrade the moment it lands (live updates refresh the frame).
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'household_entitlements'
  ) then
    alter publication supabase_realtime add table public.household_entitlements;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The checks
-- ---------------------------------------------------------------------------

-- Effective Pro feature access for a Household: a real Household with an
-- entitlement, or any Demo household. Says nothing about who is asking.
create function private.household_has_pro(p_household uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.households where id = p_household and is_demo)
      or exists (select 1 from public.household_entitlements where household_id = p_household);
$$;

-- The Household-state and entitlement half of the paid-write gate, for a
-- Member whose right to act has already been checked.
create function private.check_pro_member(p_member public.members)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.households where id = p_member.household_id and archived_at is not null) then
    raise exception 'household_archived';
  end if;
  if not private.household_has_pro(p_member.household_id) then
    raise exception 'pro_required';
  end if;
end;
$$;

-- The gate for every paid write: private.act_as (the caller may act as this
-- active Member; takes the Household lock), then household_archived if the
-- Household is archived, then pro_required without Pro. Use it in place of
-- private.act_as.
create function private.act_as_pro(p_actor uuid)
returns public.members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members;
begin
  v_member := private.act_as(p_actor);
  perform private.check_pro_member(v_member);
  return v_member;
end;
$$;

-- The gate for every paid read (reports, CSV, suggestion previews): not_allowed
-- unless the caller can see the Household (current Members, or the Demo's
-- owner), then pro_required without Pro. An archived Household's history stays
-- readable.
create function private.require_pro_reader(p_household uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_household is null or not public.can_see_household(p_household) then
    raise exception 'not_allowed';
  end if;
  if not private.household_has_pro(p_household) then
    raise exception 'pro_required';
  end if;
end;
$$;

-- Whether a purchase may start, first matching reason wins:
-- demo → archived → already_pro → not_inr → available.
create function private.pro_checkout_status(p_household uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when h.is_demo then 'demo'
    when h.archived_at is not null then 'archived'
    when exists (select 1 from public.household_entitlements e where e.household_id = h.id) then 'already_pro'
    when h.currency <> 'INR' then 'not_inr'
    else 'available'
  end
  from public.households h
  where h.id = p_household;
$$;

-- ---------------------------------------------------------------------------
-- Public calls
-- ---------------------------------------------------------------------------

-- A Household's Pro status for the offer screen and upgrade prompts:
-- {pro, granted_at, checkout}. granted_at is null for a Demo household.
create function public.household_pro_status(p_household uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_household is null or not public.can_see_household(p_household) then
    raise exception 'not_allowed';
  end if;
  return jsonb_build_object(
    'pro', private.household_has_pro(p_household),
    'granted_at', (select granted_at from public.household_entitlements where household_id = p_household),
    'checkout', private.pro_checkout_status(p_household)
  );
end;
$$;

revoke execute on function public.household_pro_status(uuid) from public, anon;
grant execute on function public.household_pro_status(uuid) to authenticated;

-- The paid-write gate without the lock, for server code that must refuse a
-- paid action before doing anything else: the same checks and errors as
-- private.act_as_pro (not_allowed, household_archived, pro_required). Returns
-- {household_id}.
create function public.check_pro_access(p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member public.members;
begin
  if p_actor is null or not public.can_act_as(p_actor) then
    raise exception 'not_allowed';
  end if;
  select * into v_member from public.members where id = p_actor;
  perform private.check_pro_member(v_member);
  return jsonb_build_object('household_id', v_member.household_id);
end;
$$;

revoke execute on function public.check_pro_access(uuid) from public, anon;
grant execute on function public.check_pro_access(uuid) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
