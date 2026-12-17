-- Spec 2: real Households and Invites. create_household, the invites table
-- and its access rules, create_invite, cancel_invite, invite_preview,
-- accept_invite, Member colours m1–m8 in joining order, four new Activity
-- kinds and invites in Realtime.
-- Design: docs/specs/01-database-design.md ("Spec 2 decisions");
-- spec: docs/specs/02-households-and-invites.md.

-- ---------------------------------------------------------------------------
-- Activity kinds
-- ---------------------------------------------------------------------------

alter table public.activity drop constraint activity_kind_check;
alter table public.activity add constraint activity_kind_check check (kind in (
  'chore_added', 'chore_edited', 'chore_deleted', 'chore_restored', 'chore_assigned',
  'chore_done', 'chore_undone',
  'swap_requested', 'swap_accepted', 'swap_declined', 'swap_cancelled',
  'demo_reset',
  'household_created', 'invite_created', 'invite_cancelled', 'member_joined'
));

-- ---------------------------------------------------------------------------
-- Invites
-- ---------------------------------------------------------------------------

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  -- Lower-cased and trimmed.
  email text not null
    check (email = lower(btrim(email)) and char_length(email) between 3 and 254),
  -- Hex SHA-256 of the 32 random bytes behind the link. The raw token is never stored.
  token_hash text not null unique,
  -- The Admin who created it.
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz,
  used_by uuid references auth.users (id) on delete set null,
  cancelled_at timestamptz,
  constraint invites_creator_in_household foreign key (household_id, created_by)
    references public.members (household_id, id),
  constraint invites_used_or_cancelled check (used_at is null or cancelled_at is null)
);

create index invites_household_email_idx on public.invites (household_id, email);

-- True when the caller's Account is the Admin of the Household.
create function public.is_household_admin(p_household uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.household_id = p_household and m.account_id = (select auth.uid()) and m.is_admin
  );
$$;

revoke execute on function public.is_household_admin(uuid) from public, anon;
grant execute on function public.is_household_admin(uuid) to authenticated;

alter table public.invites enable row level security;

-- Only the Admin reads a Household's Invites.
create policy invites_select on public.invites
  for select to authenticated using (public.is_household_admin(household_id));

-- Nobody writes Invites directly, and nobody reads token_hash.
revoke all on public.invites from anon, authenticated;
grant select (id, household_id, email, created_by, created_at, expires_at, used_at, used_by, cancelled_at)
  on public.invites to authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

-- The display name a real Member gets: the Account's display name from user
-- metadata, or the email's local part when it has none, trimmed to 30.
create function private.account_display_name(p_account uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    nullif(btrim(left(btrim(u.raw_user_meta_data ->> 'display_name'), 30)), ''),
    nullif(btrim(left(split_part(u.email, '@', 1), 30)), ''),
    'Member')
  from (select 1) as one
  left join auth.users u on u.id = p_account;
$$;

-- The next Member colour in a real Household: m1–m8 in joining order,
-- starting again at m1 after the 8th. Call under the Household lock.
create function private.next_member_colour(p_household uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select 'm' || ((count(*) % 8) + 1)::text from public.members where household_id = p_household;
$$;

-- The hash stored for a raw token (64 hex characters); null for anything else.
create function private.invite_token_hash(p_token text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_token ~ '^[0-9a-f]{64}$'
    then encode(pg_catalog.sha256(decode(p_token, 'hex')), 'hex') end;
$$;

-- An Invite's status at this moment.
create function private.invite_status(p_invite public.invites)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_invite.used_at is not null then 'used'
    when p_invite.cancelled_at is not null then 'cancelled'
    when p_invite.expires_at <= now() then 'expired'
    else 'valid'
  end;
$$;

-- Admin-only functions start here: act as the Member (taking the Household
-- lock), then check they are the Admin of a real Household.
create function private.act_as_admin(p_actor uuid)
returns public.members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members;
begin
  v_member := private.act_as(p_actor);
  if not v_member.is_admin or (select is_demo from public.households where id = v_member.household_id) then
    raise exception 'not_admin';
  end if;
  return v_member;
end;
$$;

-- ---------------------------------------------------------------------------
-- create_household
-- ---------------------------------------------------------------------------

create function public.create_household(p_name text)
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

  insert into public.members (household_id, account_id, display_name, colour, is_admin)
  values (v_household, v_account, private.account_display_name(v_account), 'm1', true)
  returning * into v_member;

  perform private.write_activity(v_household, v_member.id, 'household_created',
    v_member.display_name || ' created ' || v_name);
  return v_household;
end;
$$;

-- ---------------------------------------------------------------------------
-- create_invite and cancel_invite (Admin only)
-- ---------------------------------------------------------------------------

create function public.create_invite(p_actor uuid, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.members;
  v_email text := lower(btrim(p_email));
  v_token text;
  v_invite uuid;
  v_earlier record;
begin
  v_admin := private.act_as_admin(p_actor);
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email';
  end if;
  if exists (
    select 1 from public.members m join auth.users u on u.id = m.account_id
    where m.household_id = v_admin.household_id and lower(u.email) = v_email
  ) then
    raise exception 'already_member';
  end if;

  -- A new Invite replaces any earlier pending one for the same email.
  for v_earlier in
    update public.invites set cancelled_at = now()
    where household_id = v_admin.household_id and email = v_email
      and used_at is null and cancelled_at is null and expires_at > now()
    returning id
  loop
    perform private.write_activity(v_admin.household_id, v_admin.id, 'invite_cancelled',
      v_admin.display_name || ' cancelled the Invite for ' || v_email);
  end loop;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.invites (household_id, email, token_hash, created_by)
  values (v_admin.household_id, v_email, private.invite_token_hash(v_token), v_admin.id)
  returning id into v_invite;

  perform private.write_activity(v_admin.household_id, v_admin.id, 'invite_created',
    v_admin.display_name || ' invited ' || v_email);
  return jsonb_build_object('id', v_invite, 'token', v_token);
end;
$$;

create function public.cancel_invite(p_actor uuid, p_invite uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.members;
  v_invite public.invites;
begin
  v_admin := private.act_as_admin(p_actor);
  select * into v_invite from public.invites
  where id = p_invite and household_id = v_admin.household_id;
  if not found then
    raise exception 'invite_not_found';
  end if;
  if private.invite_status(v_invite) <> 'valid' then
    return;
  end if;

  update public.invites set cancelled_at = now() where id = p_invite;
  perform private.write_activity(v_admin.household_id, v_admin.id, 'invite_cancelled',
    v_admin.display_name || ' cancelled the Invite for ' || v_invite.email);
end;
$$;

-- ---------------------------------------------------------------------------
-- invite_preview (anyone, including signed-out visitors) and accept_invite
-- ---------------------------------------------------------------------------

create function public.invite_preview(p_token text)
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
    from public.invites i
    join public.households h on h.id = i.household_id
    join public.members m on m.id = i.created_by
    where i.token_hash = private.invite_token_hash(p_token)
  ), '{"status": "unknown"}'::jsonb);
$$;

create function public.accept_invite(p_token text)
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
  case private.invite_status(v_invite)
    when 'used' then raise exception 'invite_used';
    when 'cancelled' then raise exception 'invite_cancelled';
    when 'expired' then raise exception 'invite_expired';
    else null;
  end case;
  if (select lower(email) from auth.users where id = v_account) is distinct from v_invite.email then
    raise exception 'wrong_email';
  end if;

  update public.invites set used_at = now(), used_by = v_account where id = v_invite.id;

  -- Already a Member: the Invite is used up, nothing is added.
  if exists (
    select 1 from public.members where household_id = v_household.id and account_id = v_account
  ) then
    return v_household.id;
  end if;

  insert into public.members (household_id, account_id, display_name, colour)
  values (v_household.id, v_account, private.account_display_name(v_account),
          private.next_member_colour(v_household.id))
  returning * into v_member;

  perform private.write_activity(v_household.id, v_member.id, 'member_joined',
    v_member.display_name || ' joined ' || v_household.name);
  return v_household.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

revoke execute on function public.create_household(text) from public, anon;
grant execute on function public.create_household(text) to authenticated;
revoke execute on function public.create_invite(uuid, text) from public, anon;
grant execute on function public.create_invite(uuid, text) to authenticated;
revoke execute on function public.cancel_invite(uuid, uuid) from public, anon;
grant execute on function public.cancel_invite(uuid, uuid) to authenticated;
revoke execute on function public.accept_invite(text) from public, anon;
grant execute on function public.accept_invite(text) to authenticated;
-- The Invite page shows the preview before the visitor signs in.
revoke execute on function public.invite_preview(text) from public;
grant execute on function public.invite_preview(text) to anon, authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------

alter publication supabase_realtime add table public.invites;
