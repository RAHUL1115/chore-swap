-- Spec 5 (#29), S5-T5 (#46): custom Schedules and Rotation groups (stories 13, 14).
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: custom Schedules").
--
-- * A Schedule now repeats on a set of ISO weekdays (schedules.weekdays,
--   ascending, no repeats) every interval_weeks weeks, counted from the
--   Monday of starts_on's week. starts_on is the earliest date: the first
--   occurrence is the first chosen weekday on or after it, in a week the
--   interval allows. Existing Schedules become [starts_on's weekday], every
--   week, which is what they already did.
-- * A Rotation group (p_members) now takes turns in the order chosen. A
--   general Rotation (everyone) keeps join order and still gains joiners;
--   a group never does. Unavailability, the turn rules and Unassigned for an
--   empty or entirely unavailable group are Spec 4's.
-- * Free: a weekly Schedule on its start date's weekday with everyone taking
--   turns. Anything else (other or several weekdays, a longer interval, a
--   Rotation group) needs Household Pro: create_schedule then acts through
--   private.act_as_pro. Generation is never gated, so Spec 4 Schedules with a
--   group (free then) keep running; Schedules can't be edited.
-- * Previews come from the database's own turn rules: preview_schedule for a
--   draft, schedule_previews for the turns after the generated weeks.
-- * Room for skip and pause (S5-T6): due_occurrences is the one place that
--   decides which dates are due, and rotation turns are taken only by
--   private.generate_schedules.
-- Decided with Codex (gpt-6.3-astra) where the spec left room.

-- ---------------------------------------------------------------------------
-- Recurrence
-- ---------------------------------------------------------------------------

-- True when p_days is a usable weekday set: 1 to 7 ISO weekdays, ascending, no repeats.
create function private.weekdays_canonical(p_days smallint[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_days is not null
     and cardinality(p_days) between 1 and 7
     and p_days = (select array_agg(distinct d order by d) from unnest(p_days) d where d between 1 and 7);
$$;

alter table public.schedules
  add column weekdays smallint[],
  add column interval_weeks smallint not null default 1
    constraint schedules_interval_weeks check (interval_weeks between 1 and 52);
update public.schedules set weekdays = array[extract(isodow from starts_on)::smallint];
alter table public.schedules
  alter column weekdays set not null,
  add constraint schedules_weekdays check (private.weekdays_canonical(weekdays));
comment on column public.schedules.weekdays is
  'ISO weekdays (1 = Monday) the Schedule repeats on, ascending.';
comment on column public.schedules.interval_weeks is
  'Repeats every this many weeks, counted from the Monday of starts_on''s week.';

-- A Schedule inserted without weekdays (seed_demo, Spec 4 code) repeats on its start date's weekday.
create function private.schedules_default_weekdays()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.weekdays is null then
    new.weekdays := array[extract(isodow from new.starts_on)::smallint];
  end if;
  return new;
end;
$$;

create trigger schedules_default_weekdays
  before insert on public.schedules
  for each row execute function private.schedules_default_weekdays();

-- Whether a Schedule starting p_starts_on on p_weekdays every p_interval weeks occurs on p_day.
create function private.schedule_occurs_on(p_starts_on date, p_weekdays smallint[], p_interval integer, p_day date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_day >= p_starts_on
     and extract(isodow from p_day)::smallint = any (p_weekdays)
     and ((private.week_start(p_day) - private.week_start(p_starts_on)) / 7) % p_interval = 0;
$$;

-- The first p_count occurrence dates on or after p_from.
create function private.schedule_dates(p_starts_on date, p_weekdays smallint[], p_interval integer, p_from date, p_count integer)
returns setof date
language sql
immutable
set search_path = ''
as $$
  select d::date
  from generate_series(
    greatest(p_starts_on, p_from)::timestamp,
    -- Far enough for p_count occurrences of one weekday at the longest interval.
    (greatest(p_starts_on, p_from) + 7 * p_interval * (p_count + 1))::timestamp,
    interval '1 day'
  ) as d
  where private.schedule_occurs_on(p_starts_on, p_weekdays, p_interval, d::date)
  order by d
  limit greatest(p_count, 0);
$$;

-- Same name and arguments as Spec 4's: every date of the Schedule's recurrence
-- from p_from to p_through that has no Chore yet, oldest first. An occurrence
-- on or before one already generated is never due again.
create or replace function private.due_occurrences(p_household uuid, p_from date, p_through date)
returns table (schedule_id uuid, occurrence_on date)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, d.day::date
  from public.schedules s
  cross join lateral generate_series(
    greatest(s.starts_on, s.generate_from, p_from)::timestamp, p_through::timestamp, interval '1 day'
  ) as d(day)
  where s.household_id = p_household and s.stopped_at is null
    and private.schedule_occurs_on(s.starts_on, s.weekdays, s.interval_weeks, d.day::date)
    and not exists (
      select 1 from public.chores c where c.schedule_id = s.id and c.occurrence_on >= d.day::date
    )
  order by d.day, s.id;
$$;

-- ---------------------------------------------------------------------------
-- Turns
-- ---------------------------------------------------------------------------

-- Whose turn p_date is among p_members (current Members) holding p_positions:
-- the first at or after p_next (wrapping round) who isn't unavailable that
-- date, with the position after theirs. No row: Unassigned, the turn stays.
create function private.pick_turn(p_members uuid[], p_positions integer[], p_next integer, p_date date)
returns table (member_id uuid, next_position integer)
language sql
stable
security definer
set search_path = ''
as $$
  select s.member_id, s.position + 1
  from unnest(p_members, p_positions) as s(member_id, position)
  where not exists (
    select 1 from public.unavailability u
    where u.member_id = s.member_id and p_date between u.starts_on and u.ends_on
  )
  order by s.position < p_next, s.position
  limit 1;
$$;

-- Spec 4's, now through pick_turn so generation and previews share one rule.
create or replace function private.rotation_pick(p_schedule uuid, p_next integer, p_date date)
returns table (member_id uuid, next_position integer)
language sql
stable
security definer
set search_path = ''
as $$
  select p.member_id, p.next_position
  from (
    select coalesce(array_agg(r.member_id order by r.position), '{}') as members,
           coalesce(array_agg(r.position order by r.position), '{}') as positions
    from public.schedule_rotations r
    join public.members m on m.id = r.member_id and m.left_at is null
    where r.schedule_id = p_schedule
  ) slots
  cross join lateral private.pick_turn(slots.members, slots.positions, p_next, p_date) p;
$$;

-- The turns p_dates would get, taken in order from p_next without writing
-- anything: [{date, member_id}] (member_id null = Unassigned).
create function private.simulate_turns(p_members uuid[], p_positions integer[], p_next integer, p_dates date[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_next integer := p_next;
  v_date date;
  v_member uuid;
  v_after integer;
  v_turns jsonb := '[]';
begin
  foreach v_date in array coalesce(p_dates, '{}') loop
    v_member := null;
    select p.member_id, p.next_position into v_member, v_after
    from private.pick_turn(p_members, p_positions, v_next, v_date) p;
    if v_member is not null then
      v_next := v_after;
    end if;
    v_turns := v_turns || jsonb_build_object('date', v_date, 'member_id', v_member);
  end loop;
  return v_turns;
end;
$$;

-- ---------------------------------------------------------------------------
-- Checking a Schedule's shape
-- ---------------------------------------------------------------------------

-- The canonical weekday set for p_weekdays (null = p_starts_on's weekday);
-- raises invalid_weekdays.
create function private.clean_weekdays(p_starts_on date, p_weekdays integer[])
returns smallint[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_days smallint[];
begin
  if p_weekdays is null then
    return array[extract(isodow from p_starts_on)::smallint];
  end if;
  if cardinality(p_weekdays) = 0 or array_position(p_weekdays, null) is not null
     or exists (select 1 from unnest(p_weekdays) d where d not between 1 and 7)
     or (select count(distinct d) from unnest(p_weekdays) d) <> cardinality(p_weekdays) then
    raise exception 'invalid_weekdays';
  end if;
  select array_agg(d::smallint order by d) into v_days from unnest(p_weekdays) d;
  return v_days;
end;
$$;

-- Raises invalid_interval unless 1–52 weeks.
create function private.check_interval(p_interval integer)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_interval is null or p_interval not between 1 and 52 then
    raise exception 'invalid_interval';
  end if;
end;
$$;

-- Whether a Schedule needs Household Pro: anything but weekly on its start
-- date's weekday with everyone (lib/schedules#isCustomSchedule agrees).
create function private.schedule_is_custom(p_starts_on date, p_weekdays smallint[], p_interval integer, p_members uuid[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_members is not null
      or p_interval <> 1
      or p_weekdays is distinct from array[extract(isodow from p_starts_on)::smallint];
$$;

-- The Rotation for a new Schedule as (members, positions): everyone current
-- in join order for null, else p_members in the order given, each a current
-- Member of p_household. Raises invalid_rotation, invalid_assignee.
create function private.draft_rotation(p_household uuid, p_members uuid[], out members uuid[], out positions integer[])
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid;
begin
  if p_members is null then
    select coalesce(array_agg(m.id order by m.created_at, m.colour, m.id), '{}') into members
    from public.members m
    where m.household_id = p_household and m.left_at is null;
  else
    if cardinality(p_members) = 0 or array_position(p_members, null) is not null
       or (select count(distinct x) from unnest(p_members) x) <> cardinality(p_members) then
      raise exception 'invalid_rotation';
    end if;
    foreach v_member in array p_members loop
      perform private.household_member(p_household, v_member);
    end loop;
    members := p_members;
  end if;
  select coalesce(array_agg(i), '{}') into positions from generate_series(1, cardinality(members)) i;
end;
$$;

-- ---------------------------------------------------------------------------
-- Creating a Schedule
-- ---------------------------------------------------------------------------

drop function public.create_schedule(uuid, date, text, date, integer, text, text, uuid[]);

-- A new Schedule. p_weekdays: ISO weekdays (null = the start date's);
-- p_interval_weeks: every 1–52 weeks; p_members: a Rotation group in turn
-- order, or null for everyone (a general Rotation in join order that later
-- joiners are added to). Starts today or later (within a year). Anything but
-- weekly on the start date's weekday with everyone needs Household Pro.
-- Generates its first Chores at once.
-- Codes: invalid_name, invalid_effort, invalid_room, invalid_notes,
-- invalid_start_date, invalid_weekdays, invalid_interval, invalid_rotation,
-- invalid_assignee, household_archived, pro_required.
create function public.create_schedule(
  p_actor uuid,
  p_today date,
  p_name text,
  p_starts_on date,
  p_effort integer,
  p_room text default null,
  p_notes text default null,
  p_members uuid[] default null,
  p_weekdays integer[] default null,
  p_interval_weeks integer default 1
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_today date;
  v_fields public.chores;
  v_weekdays smallint[];
  v_rotation record;
  v_schedule public.schedules;
  v_names text;
begin
  if p_starts_on is null then
    raise exception 'invalid_start_date';
  end if;
  v_weekdays := private.clean_weekdays(p_starts_on, p_weekdays);
  perform private.check_interval(p_interval_weeks);
  if private.schedule_is_custom(p_starts_on, v_weekdays, p_interval_weeks, p_members) then
    v_actor := private.act_as_pro(p_actor);
  else
    v_actor := private.act_as(p_actor);
  end if;

  v_today := private.chore_today(v_actor.household_id, p_today);
  v_fields := private.clean_chore_fields(v_today, p_name, p_starts_on, p_effort, p_room, p_notes, false);
  if p_starts_on < v_today or p_starts_on > v_today + 365 then
    raise exception 'invalid_start_date';
  end if;
  select * into v_rotation from private.draft_rotation(v_actor.household_id, p_members);

  insert into public.schedules (household_id, name, room, notes, effort, starts_on, generate_from,
                                weekdays, interval_weeks, is_general, created_by)
  values (v_actor.household_id, v_fields.name, v_fields.room, v_fields.notes, v_fields.effort,
          p_starts_on, p_starts_on, v_weekdays, p_interval_weeks, p_members is null, v_actor.id)
  returning * into v_schedule;

  insert into public.schedule_rotations (household_id, schedule_id, member_id, position)
  select v_actor.household_id, v_schedule.id, s.member_id, s.position
  from unnest(v_rotation.members, v_rotation.positions) as s(member_id, position);

  select string_agg(m.display_name, ' → ' order by r.position) into v_names
  from public.schedule_rotations r join public.members m on m.id = r.member_id
  where r.schedule_id = v_schedule.id;

  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'schedule_created',
    v_actor.display_name || ' set up a Schedule: ' || v_schedule.name || ' '
      || private.recurrence_label(v_weekdays, p_interval_weeks)
      || ' from ' || private.date_label(p_starts_on)
      || ', taking turns ' || coalesce(v_names, 'nobody'),
    p_changes => jsonb_build_object('schedule_id', v_schedule.id));

  perform private.generate_schedules(v_actor.household_id, v_today);
  return v_schedule.id;
end;
$$;

-- "every Wednesday", "every Mon and Thu", "every 2 weeks on Mon, Wed and Fri"
-- (lib/schedules#describeRecurrence, lower case).
create function private.recurrence_label(p_weekdays smallint[], p_interval integer)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_names text[];
  v_list text;
begin
  if cardinality(p_weekdays) = 7 then
    v_list := 'every day';
    return case when p_interval = 1 then v_list else 'every ' || p_interval || ' weeks on every day' end;
  end if;
  select array_agg(
    case when cardinality(p_weekdays) = 1
         then (array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])[d]
         else (array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])[d] end
    order by d) into v_names
  from unnest(p_weekdays) d;
  v_list := case when cardinality(v_names) = 1 then v_names[1]
                 else array_to_string(v_names[1:cardinality(v_names) - 1], ', ') || ' and ' || v_names[cardinality(v_names)] end;
  return case when p_interval = 1 then 'every ' || v_list else 'every ' || p_interval || ' weeks on ' || v_list end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Previews
-- ---------------------------------------------------------------------------

-- The first p_count (1–20) occurrences a draft Schedule would have and whose
-- turn each would be, exactly as create_schedule would generate them now:
-- [{date, member_id}]. Same checks as create_schedule except Household Pro
-- (a preview changes nothing). Any current Member (or a Demo owner).
-- Codes: not_allowed, invalid_start_date, invalid_weekdays, invalid_interval,
-- invalid_rotation, invalid_assignee.
create function public.preview_schedule(
  p_household uuid,
  p_today date,
  p_starts_on date,
  p_weekdays integer[],
  p_interval_weeks integer,
  p_members uuid[],
  p_count integer default 6
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date;
  v_weekdays smallint[];
  v_rotation record;
begin
  if not public.can_see_household(p_household) then
    raise exception 'not_allowed';
  end if;
  v_today := private.chore_today(p_household, p_today);
  if p_starts_on is null or p_starts_on < v_today or p_starts_on > v_today + 365 then
    raise exception 'invalid_start_date';
  end if;
  v_weekdays := private.clean_weekdays(p_starts_on, p_weekdays);
  perform private.check_interval(p_interval_weeks);
  select * into v_rotation from private.draft_rotation(p_household, p_members);
  return private.simulate_turns(
    v_rotation.members, v_rotation.positions, 1,
    array(select private.schedule_dates(p_starts_on, v_weekdays, p_interval_weeks, p_starts_on,
                                        least(greatest(coalesce(p_count, 6), 1), 20))));
end;
$$;

-- For each running Schedule of p_household, its next p_count (1–20)
-- occurrences after Next week (the board already shows the generated weeks)
-- and whose turn each would be, from the Schedule's next turn:
-- {schedule_id: [{date, member_id}]}. Any current Member (or a Demo owner).
-- Codes: not_allowed.
create function public.schedule_previews(p_household uuid, p_today date, p_count integer default 3)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date;
  v_after date;
  v_count integer := least(greatest(coalesce(p_count, 3), 1), 20);
  v_schedule public.schedules;
  v_slots record;
  v_result jsonb := '{}';
begin
  if not public.can_see_household(p_household) then
    raise exception 'not_allowed';
  end if;
  v_today := private.chore_today(p_household, p_today);
  v_after := private.week_start(v_today) + 14;
  for v_schedule in
    select * from public.schedules where household_id = p_household and stopped_at is null order by created_at limit 200
  loop
    select coalesce(array_agg(r.member_id order by r.position), '{}') as members,
           coalesce(array_agg(r.position order by r.position), '{}') as positions
    into v_slots
    from public.schedule_rotations r
    join public.members m on m.id = r.member_id and m.left_at is null
    where r.schedule_id = v_schedule.id;
    v_result := v_result || jsonb_build_object(v_schedule.id, private.simulate_turns(
      v_slots.members, v_slots.positions, v_schedule.next_position,
      array(select private.schedule_dates(v_schedule.starts_on, v_schedule.weekdays, v_schedule.interval_weeks,
                                          greatest(v_after, v_schedule.generate_from), v_count))));
  end loop;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on function public.create_schedule(uuid, date, text, date, integer, text, text, uuid[], integer[], integer) from public, anon;
grant execute on function public.create_schedule(uuid, date, text, date, integer, text, text, uuid[], integer[], integer) to authenticated;
revoke execute on function public.preview_schedule(uuid, date, date, integer[], integer, uuid[], integer) from public, anon;
grant execute on function public.preview_schedule(uuid, date, date, integer[], integer, uuid[], integer) to authenticated;
revoke execute on function public.schedule_previews(uuid, date, integer) from public, anon;
grant execute on function public.schedule_previews(uuid, date, integer) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
