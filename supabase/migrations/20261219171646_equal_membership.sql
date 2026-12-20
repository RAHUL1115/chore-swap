-- Spec 4, S4-T2: equal membership and Invites.
-- * Every current Member of a real Household is equal (ADR 0001). The spec 2
--   Admin flag (members.is_admin) stays on record but grants nothing and is
--   no longer set; nothing reads it.
-- * A membership is active or former: members.left_at / left_reason. Former
--   Members can't read or act in the Household; a fresh Invite reactivates
--   the same Member (same id, colour and history).
-- * Any current Member of a real Household creates Invites; only an Invite's
--   creator reads or cancels it. A new Invite replaces only the creator's own
--   earlier pending Invite for that email, never another Member's. When the
--   person joins, every other pending Invite for their email is closed.
-- * Activity kinds move from a check constraint to the activity_kinds table,
--   so later tickets add kinds with one insert. New kind: member_rejoined.
-- * Notifications: per-Account, in-app notices about a Household, written
--   only by the database (private.notify, private.notify_members). Joins
--   and rejoins notify the other current Members.
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions").

-- ---------------------------------------------------------------------------
-- Active and former memberships
-- ---------------------------------------------------------------------------

alter table public.members
  add column left_at timestamptz,
  -- Why the membership ended: 'left' (departure) or 'removed' (by vote).
  add column left_reason text check (left_reason in ('left', 'removed')),
  add constraint members_left_has_reason check ((left_at is null) = (left_reason is null));

comment on column public.members.is_admin is
  'Spec 2 only: the creator of a real Household. Retired by spec 4 (equal membership); grants nothing and is no longer set.';

-- Active memberships: the lookup behind every read and write check.
create index members_active_account_idx on public.members (account_id, household_id)
  where left_at is null and account_id is not null;
create index members_active_household_idx on public.members (household_id) where left_at is null;

-- True when the caller has an active membership in the Household, or it is a
-- Demo household they own. Former Members see nothing of it.
create or replace function public.can_see_household(p_household uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.household_id = p_household and m.account_id = (select auth.uid()) and m.left_at is null
  ) or exists (
    select 1 from public.households h
    where h.id = p_household and h.is_demo and h.owner = (select auth.uid())
  );
$$;

-- True when the caller may act as the Member: their own Account's active
-- Member, or a Demo member (no Account) of a Demo household they own.
create or replace function public.can_act_as(p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select (m.account_id is not null and m.account_id = (select auth.uid()) and m.left_at is null)
        or (m.account_id is null and h.is_demo and h.owner = (select auth.uid()))
    from public.members m
    join public.households h on h.id = m.household_id
    where m.id = p_member
  ), false);
$$;

-- The caller's active Member in a real Household, acting as themselves (takes
-- the Household lock). Raises not_allowed for anyone else and for a Demo household.
create function private.act_as_real_member(p_actor uuid)
returns public.members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members;
begin
  v_member := private.act_as(p_actor);
  if v_member.account_id is null
     or (select is_demo from public.households where id = v_member.household_id) then
    raise exception 'not_allowed';
  end if;
  return v_member;
end;
$$;

-- ---------------------------------------------------------------------------
-- Activity kinds
-- ---------------------------------------------------------------------------

create table public.activity_kinds (
  kind text primary key check (kind ~ '^[a-z][a-z_]{0,62}$')
);
insert into public.activity_kinds (kind) values
  ('chore_added'), ('chore_edited'), ('chore_deleted'), ('chore_restored'), ('chore_assigned'),
  ('chore_done'), ('chore_undone'),
  ('swap_requested'), ('swap_accepted'), ('swap_declined'), ('swap_cancelled'),
  ('demo_reset'),
  ('household_created'), ('invite_created'), ('invite_cancelled'), ('member_joined'),
  ('member_rejoined')
on conflict do nothing;
-- Any kind already in use (e.g. added by another ticket's migration) stays valid.
insert into public.activity_kinds (kind) select distinct kind from public.activity on conflict do nothing;

alter table public.activity_kinds enable row level security;
revoke all on public.activity_kinds from anon, authenticated;

alter table public.activity drop constraint if exists activity_kind_check;
alter table public.activity
  add constraint activity_kind_fk foreign key (kind) references public.activity_kinds (kind);

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------

create table public.notifications (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  -- The recipient. An Account, not a Member: a Former Member can still be told
  -- about something that concerns them (e.g. a removal outcome).
  account_id uuid not null references auth.users (id) on delete cascade,
  kind text not null references public.activity_kinds (kind),
  -- Readable text written by the database.
  summary text not null,
  -- The Activity log entry it is about, if any.
  activity_id bigint references public.activity (id) on delete cascade,
  -- Kind-specific details (ids, not private payloads).
  data jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index notifications_account_idx on public.notifications (account_id, id desc);
create index notifications_unread_idx on public.notifications (account_id) where read_at is null;

alter table public.notifications enable row level security;
-- Each Account reads only its own, whatever its membership.
create policy notifications_select on public.notifications
  for select to authenticated using (account_id = (select auth.uid()));
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;

-- The one way notifications are written: one Account.
create function private.notify(
  p_household uuid,
  p_account uuid,
  p_kind text,
  p_summary text,
  p_activity bigint default null,
  p_data jsonb default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (household_id, account_id, kind, summary, activity_id, data)
  values (p_household, p_account, p_kind, p_summary, p_activity, p_data);
$$;

-- Notifies every active Member with an Account, except p_except (a Member id,
-- usually the actor). Returns how many were notified.
create function private.notify_members(
  p_household uuid,
  p_kind text,
  p_summary text,
  p_activity bigint default null,
  p_except uuid default null,
  p_data jsonb default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.notifications (household_id, account_id, kind, summary, activity_id, data)
  select p_household, m.account_id, p_kind, p_summary, p_activity, p_data
  from public.members m
  where m.household_id = p_household and m.left_at is null and m.account_id is not null
    and m.id is distinct from p_except;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Marks the caller's notifications read: the given ones, or all when p_ids is null.
create function public.mark_notifications_read(p_ids bigint[] default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.notifications set read_at = now()
  where account_id = (select auth.uid()) and read_at is null
    and (p_ids is null or id = any (p_ids));
$$;

-- ---------------------------------------------------------------------------
-- Invites: any Member creates; only the creator reads and cancels
-- ---------------------------------------------------------------------------

drop policy invites_select on public.invites;
create policy invites_select on public.invites
  for select to authenticated using (
    exists (
      select 1 from public.members m
      where m.id = invites.created_by and m.household_id = invites.household_id
        and m.account_id = (select auth.uid()) and m.left_at is null
    )
  );

comment on column public.invites.created_by is 'The Member who created it. Only they read or cancel it.';

create or replace function public.create_household(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := auth.uid();
  v_name text := btrim(p_name);
  v_household uuid;
  v_member public.members;
begin
  if v_account is null then
    raise exception 'not_allowed';
  end if;
  if v_name is null or char_length(v_name) not between 1 and 60 then
    raise exception 'invalid_name';
  end if;

  insert into public.households (name, is_demo) values (v_name, false)
  returning id into v_household;

  insert into public.members (household_id, account_id, display_name, colour)
  values (v_household, v_account, private.account_display_name(v_account), 'm1')
  returning * into v_member;

  perform private.write_activity(v_household, v_member.id, 'household_created',
    v_member.display_name || ' created ' || v_name);
  return v_household;
end;
$$;

create or replace function public.create_invite(p_actor uuid, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_email text := lower(btrim(p_email));
  v_token text;
  v_invite uuid;
  v_earlier record;
begin
  v_actor := private.act_as_real_member(p_actor);
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email';
  end if;
  if exists (
    select 1 from public.members m join auth.users u on u.id = m.account_id
    where m.household_id = v_actor.household_id and m.left_at is null and lower(u.email) = v_email
  ) then
    raise exception 'already_member';
  end if;

  -- A new Invite replaces the creator's own earlier pending one for the same
  -- email. Other Members' Invites are left alone.
  for v_earlier in
    update public.invites set cancelled_at = now()
    where household_id = v_actor.household_id and email = v_email and created_by = v_actor.id
      and used_at is null and cancelled_at is null and expires_at > now()
    returning id
  loop
    perform private.write_activity(v_actor.household_id, v_actor.id, 'invite_cancelled',
      v_actor.display_name || ' cancelled the Invite for ' || v_email);
  end loop;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.invites (household_id, email, token_hash, created_by)
  values (v_actor.household_id, v_email, private.invite_token_hash(v_token), v_actor.id)
  returning id into v_invite;

  perform private.write_activity(v_actor.household_id, v_actor.id, 'invite_created',
    v_actor.display_name || ' invited ' || v_email);
  return jsonb_build_object('id', v_invite, 'token', v_token);
end;
$$;

create or replace function public.cancel_invite(p_actor uuid, p_invite uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_invite public.invites;
begin
  v_actor := private.act_as_real_member(p_actor);
  -- Someone else's Invite is as good as missing.
  select * into v_invite from public.invites
  where id = p_invite and household_id = v_actor.household_id and created_by = v_actor.id;
  if not found then
    raise exception 'invite_not_found';
  end if;
  if private.invite_status(v_invite) <> 'valid' then
    return;
  end if;

  update public.invites set cancelled_at = now() where id = p_invite;
  perform private.write_activity(v_actor.household_id, v_actor.id, 'invite_cancelled',
    v_actor.display_name || ' cancelled the Invite for ' || v_invite.email);
end;
$$;

create or replace function public.invite_preview(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select jsonb_build_object(
      'status', private.invite_status(i),
      'household_name', h.name,
      'email', i.email,
      'inviter_name', m.display_name)
      || case
           when private.invite_status(i) = 'used'
             and i.used_by = (select auth.uid())
             and exists (
               select 1 from public.members me
               where me.household_id = i.household_id and me.account_id = i.used_by and me.left_at is null
             )
           then jsonb_build_object('household_id', i.household_id)
           else '{}'::jsonb
         end
    from public.invites i
    join public.households h on h.id = i.household_id
    join public.members m on m.id = i.created_by
    where i.token_hash = private.invite_token_hash(p_token)
  ), '{"status": "unknown"}'::jsonb);
$$;

-- Joining: a new Member, or a Former Member reactivated as the same Member.
create or replace function public.accept_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := auth.uid();
  v_household public.households;
  v_invite public.invites;
  v_member public.members;
  v_kind text;
  v_summary text;
  v_activity bigint;
begin
  if v_account is null then
    raise exception 'not_allowed';
  end if;
  select * into v_invite from public.invites where token_hash = private.invite_token_hash(p_token);
  if not found then
    raise exception 'invite_not_found';
  end if;

  -- Under the lock, read the Invite again and check everything.
  v_household := private.lock_household(v_invite.household_id);
  select * into v_invite from public.invites where id = v_invite.id;
  select * into v_member from public.members where household_id = v_household.id and account_id = v_account;

  case private.invite_status(v_invite)
    when 'used' then
      -- The person who used it is taken back in while still a Member; anyone else is refused.
      if v_invite.used_by = v_account and v_member.id is not null and v_member.left_at is null then
        return v_household.id;
      end if;
      raise exception 'invite_used';
    when 'cancelled' then raise exception 'invite_cancelled';
    when 'expired' then raise exception 'invite_expired';
    else null;
  end case;
  if (select lower(email) from auth.users where id = v_account) is distinct from v_invite.email then
    raise exception 'wrong_email';
  end if;

  update public.invites set used_at = now(), used_by = v_account where id = v_invite.id;

  -- Already a current Member: the Invite is used up, nothing is added.
  if v_member.id is not null and v_member.left_at is null then
    return v_household.id;
  end if;

  if v_member.id is not null then
    update public.members set left_at = null, left_reason = null
    where id = v_member.id
    returning * into v_member;
    v_kind := 'member_rejoined';
    v_summary := v_member.display_name || ' rejoined ' || v_household.name;
  else
    insert into public.members (household_id, account_id, display_name, colour)
    values (v_household.id, v_account, private.account_display_name(v_account),
            private.next_member_colour(v_household.id))
    returning * into v_member;
    v_kind := 'member_joined';
    v_summary := v_member.display_name || ' joined ' || v_household.name;
  end if;

  -- Other Members' pending Invites for this email have done their job.
  update public.invites set cancelled_at = now()
  where household_id = v_household.id and email = v_invite.email and id <> v_invite.id
    and used_at is null and cancelled_at is null and expires_at > now();

  v_activity := private.write_activity(v_household.id, v_member.id, v_kind, v_summary);
  perform private.notify_members(v_household.id, v_kind, v_summary, v_activity, v_member.id);
  return v_household.id;
end;
$$;

-- The spec 2 Admin checks are gone.
drop function private.act_as_admin(uuid);
drop function public.is_household_admin(uuid);

-- ---------------------------------------------------------------------------
-- Migration check: every membership is active, every Invite keeps its creator
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from public.members where left_at is not null) then
    raise exception 'equal membership migration: unexpected former memberships';
  end if;
  if exists (
    select 1 from public.households h
    where not h.is_demo
      and not exists (select 1 from public.members m where m.household_id = h.id and m.account_id is not null)
  ) then
    raise notice 'equal membership migration: some real Households have no Account-backed Member';
  end if;
  if exists (
    select 1 from public.invites i
    where not exists (select 1 from public.members m where m.id = i.created_by and m.household_id = i.household_id)
  ) then
    raise exception 'equal membership migration: an Invite lost its creator';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Realtime
-- ---------------------------------------------------------------------------

revoke execute on function public.mark_notifications_read(bigint[]) from public, anon;
grant execute on function public.mark_notifications_read(bigint[]) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

alter publication supabase_realtime add table public.notifications;
