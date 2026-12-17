-- Spec 1 database base: tables, constraints, indexes, row-level security,
-- grants, the shared helpers and the Realtime publication.
-- Design: docs/specs/01-database-design.md. Vocabulary: GLOSSARY.md.

-- Internal helpers live in their own schema, which the API never exposes and
-- signed-in users can't use.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  is_demo boolean not null default false,
  -- The Account that owns a Demo household. Deleting the Account deletes its demo.
  owner uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint households_demo_has_owner check (not is_demo or owner is not null)
);

-- At most one Demo household per owner.
create unique index households_one_demo_per_owner on public.households (owner) where is_demo;

create table public.members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  -- Empty for Demo members.
  account_id uuid references auth.users (id) on delete set null,
  display_name text not null
    check (char_length(display_name) between 1 and 30 and display_name = btrim(display_name)),
  -- A key into the design's Member palette (m1, m2, …), not a raw colour.
  colour text not null check (colour ~ '^m[0-9]{1,2}$'),
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  constraint members_one_per_account unique (household_id, account_id),
  constraint members_household_id_id unique (household_id, id)
);

create index members_account_id_idx on public.members (account_id) where account_id is not null;

create table public.chores (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  room text check (room in ('Kitchen', 'Bathroom', 'Living room', 'Bedroom', 'Outdoors', 'Other')),
  notes text check (char_length(notes) <= 200),
  due_date date not null,
  effort smallint not null check (effort between 1 and 3),
  -- Empty = Unassigned.
  assignee_id uuid,
  done boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chores_household_id_id unique (household_id, id),
  constraint chores_assignee_in_household foreign key (household_id, assignee_id)
    references public.members (household_id, id),
  constraint chores_done_has_assignee check (not done or assignee_id is not null)
);

create index chores_household_due_idx on public.chores (household_id, due_date);
create index chores_household_assignee_idx on public.chores (household_id, assignee_id);

create table public.swap_requests (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  sender_id uuid not null,
  recipient_id uuid not null,
  offered_chore_id uuid not null,
  requested_chore_id uuid not null,
  -- {name, due_date, effort, assignee_id} when the request was sent.
  offered_snapshot jsonb not null,
  requested_snapshot jsonb not null,
  note text check (char_length(note) <= 200),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  cancel_reason text,
  -- Per Chore, the fields that differ: value when requested and value now.
  changed_fields jsonb,
  -- {sender: {before, after}, recipient: {before, after}}, on acceptance.
  totals jsonb,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  constraint swap_requests_household_id_id unique (household_id, id),
  constraint swap_requests_sender_in_household foreign key (household_id, sender_id)
    references public.members (household_id, id),
  constraint swap_requests_recipient_in_household foreign key (household_id, recipient_id)
    references public.members (household_id, id),
  constraint swap_requests_resolver_in_household foreign key (household_id, resolved_by)
    references public.members (household_id, id),
  constraint swap_requests_offered_in_household foreign key (household_id, offered_chore_id)
    references public.chores (household_id, id),
  constraint swap_requests_requested_in_household foreign key (household_id, requested_chore_id)
    references public.chores (household_id, id),
  constraint swap_requests_two_members check (sender_id <> recipient_id),
  constraint swap_requests_two_chores check (offered_chore_id <> requested_chore_id),
  constraint swap_requests_resolved_when_closed check ((status = 'pending') = (resolved_at is null))
);

-- Backstop for "one pending request per Chore" (the functions also check both sides).
create unique index swap_requests_one_pending_offered
  on public.swap_requests (offered_chore_id) where status = 'pending';
create unique index swap_requests_one_pending_requested
  on public.swap_requests (requested_chore_id) where status = 'pending';
create index swap_requests_household_status_idx on public.swap_requests (household_id, status);

create table public.activity (
  -- Identity, so the order of entries is exact.
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  -- Empty for a demo reset.
  actor_member_id uuid,
  -- The real login behind the acting Member (the owner, for a Demo member).
  actor_account_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in (
    'chore_added', 'chore_edited', 'chore_deleted', 'chore_restored', 'chore_assigned',
    'chore_done', 'chore_undone',
    'swap_requested', 'swap_accepted', 'swap_declined', 'swap_cancelled',
    'demo_reset'
  )),
  chore_id uuid,
  request_id uuid,
  -- Readable text written by the database, e.g. "Maya assigned Clean fridge to Priya".
  summary text not null,
  -- {field: {old, new}}.
  changes jsonb,
  -- The full Chore row (deletions).
  snapshot jsonb,
  created_at timestamptz not null default now(),
  constraint activity_actor_in_household foreign key (household_id, actor_member_id)
    references public.members (household_id, id),
  constraint activity_chore_in_household foreign key (household_id, chore_id)
    references public.chores (household_id, id),
  constraint activity_request_in_household foreign key (household_id, request_id)
    references public.swap_requests (household_id, id)
);

create index activity_household_id_idx on public.activity (household_id, id desc);

-- ---------------------------------------------------------------------------
-- Reading: one rule, can_see_household
-- ---------------------------------------------------------------------------

-- True when the caller is a Member of the Household through their Account,
-- or it is a Demo household they own.
create function public.can_see_household(p_household uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.household_id = p_household and m.account_id = (select auth.uid())
  ) or exists (
    select 1 from public.households h
    where h.id = p_household and h.is_demo and h.owner = (select auth.uid())
  );
$$;

alter table public.households enable row level security;
alter table public.members enable row level security;
alter table public.chores enable row level security;
alter table public.swap_requests enable row level security;
alter table public.activity enable row level security;

create policy households_select on public.households
  for select to authenticated using (public.can_see_household(id));
create policy members_select on public.members
  for select to authenticated using (public.can_see_household(household_id));
create policy chores_select on public.chores
  for select to authenticated using (public.can_see_household(household_id));
create policy swap_requests_select on public.swap_requests
  for select to authenticated using (public.can_see_household(household_id));
create policy activity_select on public.activity
  for select to authenticated using (public.can_see_household(household_id));

-- Nobody writes to tables directly: every write goes through a function.
revoke all on public.households, public.members, public.chores, public.swap_requests, public.activity
  from anon, authenticated;
grant select on public.households, public.members, public.chores, public.swap_requests, public.activity
  to authenticated;

-- ---------------------------------------------------------------------------
-- Who is acting: one rule, in one place
-- ---------------------------------------------------------------------------

-- True when the caller may act as the Member: it is their own Account's
-- Member, or a Demo member (no Account) of a Demo household they own.
create function public.can_act_as(p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select (m.account_id is not null and m.account_id = (select auth.uid()))
        or (m.account_id is null and h.is_demo and h.owner = (select auth.uid()))
    from public.members m
    join public.households h on h.id = m.household_id
    where m.id = p_member
  ), false);
$$;

-- ---------------------------------------------------------------------------
-- Internal helpers (not executable by users)
-- ---------------------------------------------------------------------------

-- The one lock per Household: every writing function takes it first, then
-- reads and re-checks everything. Returns the locked Household row; raises
-- not_allowed when it doesn't exist.
create function private.lock_household(p_household uuid)
returns public.households
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household public.households;
begin
  select * into v_household from public.households where id = p_household for update;
  if not found then
    raise exception 'not_allowed';
  end if;
  return v_household;
end;
$$;

-- Start of every writing function: find the acting Member's Household, take
-- its lock, then check (under the lock) that the caller may act as that
-- Member. Returns the acting Member; raises not_allowed otherwise.
create function private.act_as(p_actor uuid)
returns public.members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household uuid;
  v_member public.members;
begin
  select household_id into v_household from public.members where id = p_actor;
  if v_household is null then
    raise exception 'not_allowed';
  end if;
  perform private.lock_household(v_household);
  if not public.can_act_as(p_actor) then
    raise exception 'not_allowed';
  end if;
  select * into v_member from public.members where id = p_actor;
  return v_member;
end;
$$;

-- "Today" comes from the browser; it is accepted only within one day of the
-- server's date.
create function private.check_today(p_today date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_today is null or abs(p_today - current_date) > 1 then
    raise exception 'invalid_today';
  end if;
end;
$$;

-- The Monday of the Monday–Sunday week containing p_day.
create function private.week_start(p_day date)
returns date
language sql
immutable
set search_path = ''
as $$
  select p_day - (extract(isodow from p_day)::int - 1);
$$;

-- Sum of the Effort of the Member's non-deleted Chores due in the week
-- containing p_day, done or not.
create function private.weekly_total(p_member uuid, p_day date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(c.effort), 0)::int
  from public.chores c
  where c.assignee_id = p_member
    and c.deleted_at is null
    and c.due_date between private.week_start(p_day) and private.week_start(p_day) + 6;
$$;

-- A Chore as stored in a request snapshot.
create function private.chore_snapshot(p_chore public.chores)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'name', p_chore.name,
    'due_date', p_chore.due_date,
    'effort', p_chore.effort,
    'assignee_id', p_chore.assignee_id
  );
$$;

-- The one way Activity log entries are written. The acting Account defaults
-- to the caller; created_at defaults to now.
create function private.write_activity(
  p_household uuid,
  p_actor_member uuid,
  p_kind text,
  p_summary text,
  p_chore uuid default null,
  p_request uuid default null,
  p_changes jsonb default null,
  p_snapshot jsonb default null,
  p_created_at timestamptz default now(),
  p_actor_account uuid default auth.uid()
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.activity (
    household_id, actor_member_id, actor_account_id, kind, chore_id, request_id,
    summary, changes, snapshot, created_at
  ) values (
    p_household, p_actor_member, p_actor_account, p_kind, p_chore, p_request,
    p_summary, p_changes, p_snapshot, p_created_at
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Keep chores.updated_at current.
create function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger chores_touch_updated_at
  before update on public.chores
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Function privileges: signed-in users only; internal helpers for nobody
-- ---------------------------------------------------------------------------

revoke execute on function public.can_see_household(uuid) from public, anon;
grant execute on function public.can_see_household(uuid) to authenticated;
revoke execute on function public.can_act_as(uuid) from public, anon;
grant execute on function public.can_act_as(uuid) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
alter default privileges in schema private revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------

alter publication supabase_realtime add table
  public.chores, public.swap_requests, public.activity, public.members;
