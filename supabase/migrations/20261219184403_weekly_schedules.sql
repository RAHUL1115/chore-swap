-- Spec 4 (#28), S4-T6 (#34): weekly Schedules and Rotations (stories 15–18).
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions: weekly Schedules").
--
-- * A Schedule repeats one Chore (name, Room, Effort, notes) every week on its
--   start date's weekday, from the start date on. Its Rotation is the
--   Members who take turns, in join order. A general Rotation (made with
--   everyone) gains every Member who joins or rejoins later, at the end;
--   departure drops a Member from every Rotation (trigger on members.left_at,
--   so it runs inside the departure transaction).
-- * Generation is on demand: generate_schedule_chores, which the board calls
--   on load, creates the ordinary Chores due in This week and Next week (the
--   Household's calendar), at most 50 a call, oldest date first. Each
--   occurrence is unique per (Schedule, original occurrence date) even after
--   the Chore is edited or soft-deleted, so retries never create a second
--   one, and the turn only moves when a Chore is created. A missed run is
--   caught up later within the window.
-- * Turns: start at the slot at or after the Schedule's next_position
--   (wrapping round), skip Members unavailable on the date (inclusive
--   ranges), continue after the Member selected. Nobody available: the Chore
--   is Unassigned and the turn stays. What happens to a Chore afterwards
--   (completion, swap, cover, edit, deletion) never rewrites later turns.
-- * Stopping a Schedule ends generation; its Chores stay.
-- * Archived Households generate nothing; restoring moves every Schedule's
--   generate_from to the restore date, so the archived period stays empty.
-- Decided with Codex (gpt-6.3-astra) where the spec left room.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.schedules (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  -- The Chore fields every occurrence starts with.
  name text not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  room text check (room in ('Kitchen', 'Bathroom', 'Living room', 'Bedroom', 'Outdoors', 'Other')),
  notes text check (char_length(notes) <= 200),
  effort smallint not null check (effort between 1 and 3),
  -- The first occurrence; every later one is on the same weekday.
  starts_on date not null,
  -- Occurrences before this date are never generated (moves on restore).
  generate_from date not null,
  -- Made with everyone: Members who join later are appended.
  is_general boolean not null,
  -- The Rotation position whose turn is next (see rotation_pick).
  next_position integer not null default 1,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  stopped_at timestamptz,
  stopped_by uuid,
  constraint schedules_household_id_id unique (household_id, id),
  constraint schedules_creator_fk foreign key (household_id, created_by)
    references public.members (household_id, id) deferrable initially deferred,
  constraint schedules_stopper_fk foreign key (household_id, stopped_by)
    references public.members (household_id, id) deferrable initially deferred
);
create index schedules_active_idx on public.schedules (household_id) where stopped_at is null;

create table public.schedule_rotations (
  household_id uuid not null,
  schedule_id uuid not null,
  member_id uuid not null,
  -- Grows only: a later joiner goes after everyone, and no position is reused.
  position integer not null check (position > 0),
  primary key (schedule_id, member_id),
  constraint schedule_rotations_position unique (schedule_id, position),
  constraint schedule_rotations_schedule_fk foreign key (household_id, schedule_id)
    references public.schedules (household_id, id) on delete cascade,
  constraint schedule_rotations_member_fk foreign key (household_id, member_id)
    references public.members (household_id, id) deferrable initially deferred
);
create index schedule_rotations_member_idx on public.schedule_rotations (member_id);

create table public.unavailability (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid not null,
  -- Inclusive.
  starts_on date not null,
  ends_on date not null,
  created_at timestamptz not null default now(),
  constraint unavailability_household_id_id unique (household_id, id),
  constraint unavailability_dates check (ends_on >= starts_on and ends_on - starts_on <= 365),
  constraint unavailability_member_fk foreign key (household_id, member_id)
    references public.members (household_id, id) deferrable initially deferred
);
create index unavailability_member_idx on public.unavailability (member_id, ends_on);

-- An occurrence remembers its Schedule and original date, whatever edits follow.
alter table public.chores
  add column schedule_id uuid,
  add column occurrence_on date,
  add constraint chores_occurrence_pair check ((schedule_id is null) = (occurrence_on is null)),
  add constraint chores_schedule_fk foreign key (household_id, schedule_id)
    references public.schedules (household_id, id) deferrable initially deferred;
comment on column public.chores.occurrence_on is
  'For a Chore a Schedule generated: its original occurrence date (due_date may be edited since).';
-- Deleted Chores keep their slot: one occurrence per Schedule and date, ever.
create unique index chores_one_per_occurrence on public.chores (schedule_id, occurrence_on)
  where schedule_id is not null;

alter table public.schedules enable row level security;
alter table public.schedule_rotations enable row level security;
alter table public.unavailability enable row level security;
create policy schedules_select on public.schedules
  for select to authenticated using (public.can_see_household(household_id));
create policy schedule_rotations_select on public.schedule_rotations
  for select to authenticated using (public.can_see_household(household_id));
create policy unavailability_select on public.unavailability
  for select to authenticated using (public.can_see_household(household_id));
revoke all on public.schedules, public.schedule_rotations, public.unavailability from anon, authenticated;
grant select on public.schedules, public.schedule_rotations, public.unavailability to authenticated;

insert into public.activity_kinds (kind) values
  ('schedule_created'), ('schedule_stopped'), ('chore_scheduled'),
  ('unavailability_added'), ('unavailability_removed')
on conflict do nothing;

-- No new Schedules while archived (S4-T4's pause).
create trigger schedules_paused_when_archived
  before insert on public.schedules
  for each row execute function private.paused_when_archived();

-- ---------------------------------------------------------------------------
-- Rotations follow membership
-- ---------------------------------------------------------------------------

-- A Member who joins or rejoins goes to the end of every running general
-- Rotation; one who leaves or is removed drops out of every Rotation. Runs in
-- the same transaction as the membership change (e.g. private.end_membership).
create function private.rotations_follow_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.left_at is not null then
    if tg_op = 'UPDATE' and old.left_at is null then
      delete from public.schedule_rotations where member_id = new.id;
    end if;
  elsif tg_op = 'INSERT' or old.left_at is not null then
    insert into public.schedule_rotations (household_id, schedule_id, member_id, position)
    -- After every position still held and the last one used (next_position - 1,
    -- whose holder may have left since), so no position is ever reused.
    select s.household_id, s.id, new.id,
           greatest(coalesce((select max(r.position) from public.schedule_rotations r where r.schedule_id = s.id), 0),
                    s.next_position - 1) + 1
    from public.schedules s
    where s.household_id = new.household_id and s.is_general and s.stopped_at is null
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger members_rotations
  after insert or update of left_at on public.members
  for each row execute function private.rotations_follow_membership();

-- Restoring a Household resumes generation from its current date: nothing is
-- generated for the archived period.
create function private.schedules_resume_on_restore()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.schedules
  set generate_from = greatest(generate_from, private.household_today(new.id))
  where household_id = new.id and stopped_at is null;
  return new;
end;
$$;

create trigger households_schedules_resume
  after update of archived_at on public.households
  for each row when (old.archived_at is not null and new.archived_at is null)
  execute function private.schedules_resume_on_restore();

-- ---------------------------------------------------------------------------
-- Generation
-- ---------------------------------------------------------------------------

-- Occurrences of p_household's running Schedules from p_from to p_through
-- that have no Chore yet, oldest first. An occurrence on or before one already
-- generated is never due again (edits and deletions keep their slot).
create function private.due_occurrences(p_household uuid, p_from date, p_through date)
returns table (schedule_id uuid, occurrence_on date)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, d.day::date
  from public.schedules s
  cross join lateral (select greatest(s.starts_on, s.generate_from, p_from) as lower) l
  cross join lateral generate_series(
    (s.starts_on + 7 * ((l.lower - s.starts_on + 6) / 7))::timestamp, p_through::timestamp, interval '7 days'
  ) as d(day)
  where s.household_id = p_household and s.stopped_at is null
    and not exists (
      select 1 from public.chores c where c.schedule_id = s.id and c.occurrence_on >= d.day::date
    )
  order by d.day, s.id;
$$;

-- Whose turn p_date is: the first current Member in the Rotation at or after
-- position p_next (wrapping round) who isn't unavailable that date, with the
-- position after theirs. No row: nobody is available (Unassigned).
create function private.rotation_pick(p_schedule uuid, p_next integer, p_date date)
returns table (member_id uuid, next_position integer)
language sql
stable
security definer
set search_path = ''
as $$
  select r.member_id, r.position + 1
  from public.schedule_rotations r
  join public.members m on m.id = r.member_id and m.left_at is null
  where r.schedule_id = p_schedule
    and not exists (
      select 1 from public.unavailability u
      where u.member_id = r.member_id and p_date between u.starts_on and u.ends_on
    )
  order by r.position < p_next, r.position
  limit 1;
$$;

-- Creates up to p_limit due occurrences of p_household's Schedules (already
-- locked) in This week and Next week of p_today. Nothing while archived.
-- Returns {created, more}: more = further occurrences are due.
create function private.generate_schedules(p_household uuid, p_today date, p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_due record;
  v_schedule public.schedules;
  v_member uuid;
  v_next integer;
  v_chore public.chores;
  v_name text;
  v_created integer := 0;
  v_more boolean := false;
begin
  if (select archived_at from public.households where id = p_household) is not null then
    return jsonb_build_object('created', 0, 'more', false);
  end if;

  for v_due in
    select * from private.due_occurrences(p_household, private.week_start(p_today), private.week_start(p_today) + 13)
    limit p_limit + 1
  loop
    if v_created >= p_limit then
      v_more := true;
      exit;
    end if;
    select * into v_schedule from public.schedules where id = v_due.schedule_id;
    v_member := null;
    v_next := v_schedule.next_position;
    select p.member_id, p.next_position into v_member, v_next
    from private.rotation_pick(v_schedule.id, v_schedule.next_position, v_due.occurrence_on) p;

    v_chore := null;
    insert into public.chores (household_id, name, room, notes, due_date, effort, assignee_id, schedule_id, occurrence_on)
    values (p_household, v_schedule.name, v_schedule.room, v_schedule.notes, v_due.occurrence_on,
            v_schedule.effort, v_member, v_schedule.id, v_due.occurrence_on)
    on conflict (schedule_id, occurrence_on) where schedule_id is not null do nothing
    returning * into v_chore;
    if v_chore.id is null then
      continue;
    end if;

    if v_member is not null then
      update public.schedules set next_position = v_next where id = v_schedule.id;
      select display_name into v_name from public.members where id = v_member;
    end if;
    perform private.write_activity(
      p_household, null, 'chore_scheduled',
      'Weekly schedule added ' || v_chore.name || ' for ' || private.date_label(v_chore.due_date)
        || case when v_member is null then ', Unassigned: nobody in the Rotation was available'
                else ', ' || v_name || '''s turn' end,
      p_chore => v_chore.id,
      p_changes => jsonb_build_object('schedule_id', v_schedule.id, 'occurrence_on', v_due.occurrence_on),
      p_snapshot => to_jsonb(v_chore),
      p_actor_account => null);
    v_created := v_created + 1;
  end loop;

  return jsonb_build_object('created', v_created, 'more', v_more);
end;
$$;

-- Creates the Chores p_household's Schedules have due in This week and Next
-- week (the Household's calendar; p_today as for add_chore), up to 50 a call.
-- Any current Member (or a Demo household's owner) may call it; it is safe to
-- call repeatedly and concurrently. Returns {created, more}: call again while
-- more is true.
create function public.generate_schedule_chores(p_household uuid, p_today date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date;
begin
  if not public.can_see_household(p_household) then
    raise exception 'not_allowed';
  end if;
  v_today := private.chore_today(p_household, p_today);
  -- Most calls have nothing to do: check before taking the lock.
  if not exists (
    select 1 from private.due_occurrences(p_household, private.week_start(v_today), private.week_start(v_today) + 13)
  ) then
    return jsonb_build_object('created', 0, 'more', false);
  end if;
  perform private.lock_household(p_household);
  if not public.can_see_household(p_household) then
    raise exception 'not_allowed';
  end if;
  -- Again under the lock: the time zone may have changed meanwhile.
  v_today := private.chore_today(p_household, p_today);
  return private.generate_schedules(p_household, v_today);
end;
$$;

-- ---------------------------------------------------------------------------
-- Schedules
-- ---------------------------------------------------------------------------

-- A new weekly Schedule. p_members: the Rotation (current Members of the
-- Household); null = everyone, a general Rotation later joiners are added to.
-- Either way the order is join order. Starts today or later (within a year),
-- on the start date's weekday. Generates its first Chores at once.
-- Codes: invalid_name, invalid_effort, invalid_room, invalid_notes,
-- invalid_start_date, invalid_rotation, invalid_assignee.
create function public.create_schedule(
  p_actor uuid,
  p_today date,
  p_name text,
  p_starts_on date,
  p_effort integer,
  p_room text default null,
  p_notes text default null,
  p_members uuid[] default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_today date;
  v_fields public.chores;
  v_schedule public.schedules;
  v_member uuid;
  v_names text;
begin
  v_today := private.chore_today(v_actor.household_id, p_today);
  if p_starts_on is null then
    raise exception 'invalid_start_date';
  end if;
  v_fields := private.clean_chore_fields(v_today, p_name, p_starts_on, p_effort, p_room, p_notes, false);
  if p_starts_on < v_today or p_starts_on > v_today + 365 then
    raise exception 'invalid_start_date';
  end if;
  if p_members is not null then
    if cardinality(p_members) = 0 or array_position(p_members, null) is not null then
      raise exception 'invalid_rotation';
    end if;
    foreach v_member in array p_members loop
      perform private.household_member(v_actor.household_id, v_member);
    end loop;
  end if;

  insert into public.schedules (household_id, name, room, notes, effort, starts_on, generate_from, is_general, created_by)
  values (v_actor.household_id, v_fields.name, v_fields.room, v_fields.notes, v_fields.effort,
          p_starts_on, p_starts_on, p_members is null, v_actor.id)
  returning * into v_schedule;

  insert into public.schedule_rotations (household_id, schedule_id, member_id, position)
  select v_actor.household_id, v_schedule.id, m.id, row_number() over (order by m.created_at, m.colour, m.id)
  from public.members m
  where m.household_id = v_actor.household_id and m.left_at is null
    and (p_members is null or m.id = any (p_members));

  select string_agg(m.display_name, ' → ' order by r.position) into v_names
  from public.schedule_rotations r join public.members m on m.id = r.member_id
  where r.schedule_id = v_schedule.id;

  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'schedule_created',
    v_actor.display_name || ' set up a weekly Schedule: ' || v_schedule.name || ' every '
      || trim(to_char(p_starts_on, 'Day')) || ' from ' || private.date_label(p_starts_on)
      || ', taking turns ' || v_names,
    p_changes => jsonb_build_object('schedule_id', v_schedule.id));

  perform private.generate_schedules(v_actor.household_id, v_today);
  return v_schedule.id;
end;
$$;

-- Stops a Schedule: nothing more is generated; its Chores stay. Any current
-- Member may. Stopping a stopped Schedule changes nothing.
-- Codes: schedule_not_found.
create function public.stop_schedule(p_actor uuid, p_schedule uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_schedule public.schedules;
begin
  select * into v_schedule from public.schedules
  where id = p_schedule and household_id = v_actor.household_id;
  if not found then
    raise exception 'schedule_not_found';
  end if;
  if v_schedule.stopped_at is not null then
    return;
  end if;

  update public.schedules set stopped_at = now(), stopped_by = v_actor.id where id = v_schedule.id;
  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'schedule_stopped',
    v_actor.display_name || ' stopped the weekly Schedule for ' || v_schedule.name,
    p_changes => jsonb_build_object('schedule_id', v_schedule.id));
end;
$$;

-- ---------------------------------------------------------------------------
-- Unavailable dates
-- ---------------------------------------------------------------------------

-- The acting Member declares themselves unavailable from p_starts_on to
-- p_ends_on (inclusive; ending today or later, at most a year long). Only
-- assignments generated afterwards skip them. Codes: invalid_dates.
create function public.add_unavailability(p_actor uuid, p_today date, p_starts_on date, p_ends_on date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_today date;
  v_id uuid;
begin
  v_today := private.chore_today(v_actor.household_id, p_today);
  if p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on
     or p_ends_on - p_starts_on > 365 or p_ends_on < v_today then
    raise exception 'invalid_dates';
  end if;

  insert into public.unavailability (household_id, member_id, starts_on, ends_on)
  values (v_actor.household_id, v_actor.id, p_starts_on, p_ends_on)
  returning id into v_id;
  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'unavailability_added',
    v_actor.display_name || ' is unavailable '
      || case when p_starts_on = p_ends_on then 'on ' || private.date_label(p_starts_on)
              else 'from ' || private.date_label(p_starts_on) || ' to ' || private.date_label(p_ends_on) end,
    p_changes => jsonb_build_object('starts_on', p_starts_on, 'ends_on', p_ends_on));
  return v_id;
end;
$$;

-- The acting Member removes one of their own unavailable date ranges.
-- Codes: unavailability_not_found.
create function public.remove_unavailability(p_actor uuid, p_unavailability uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_row public.unavailability;
begin
  delete from public.unavailability
  where id = p_unavailability and member_id = v_actor.id
  returning * into v_row;
  if v_row.id is null then
    raise exception 'unavailability_not_found';
  end if;
  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'unavailability_removed',
    v_actor.display_name || ' is no longer unavailable '
      || case when v_row.starts_on = v_row.ends_on then 'on ' || private.date_label(v_row.starts_on)
              else 'from ' || private.date_label(v_row.starts_on) || ' to ' || private.date_label(v_row.ends_on) end,
    p_changes => jsonb_build_object('starts_on', v_row.starts_on, 'ends_on', v_row.ends_on));
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Realtime
-- ---------------------------------------------------------------------------

revoke execute on function public.generate_schedule_chores(uuid, date) from public, anon;
grant execute on function public.generate_schedule_chores(uuid, date) to authenticated;
revoke execute on function public.create_schedule(uuid, date, text, date, integer, text, text, uuid[]) from public, anon;
grant execute on function public.create_schedule(uuid, date, text, date, integer, text, text, uuid[]) to authenticated;
revoke execute on function public.stop_schedule(uuid, uuid) from public, anon;
grant execute on function public.stop_schedule(uuid, uuid) to authenticated;
revoke execute on function public.add_unavailability(uuid, date, date, date) from public, anon;
grant execute on function public.add_unavailability(uuid, date, date, date) to authenticated;
revoke execute on function public.remove_unavailability(uuid, uuid) from public, anon;
grant execute on function public.remove_unavailability(uuid, uuid) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

alter publication supabase_realtime add table public.schedules, public.schedule_rotations, public.unavailability;
