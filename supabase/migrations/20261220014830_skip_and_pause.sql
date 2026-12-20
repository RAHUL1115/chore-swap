-- Spec 5 (#29), S5-T6 (#47): skip and pause (story 15). Household Pro.
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: skip and pause").
--
-- * Skipping one occurrence consumes its turn and is remembered across
--   regeneration (public.schedule_skips, one per Schedule and date).
--   - A future occurrence with no Chore yet: the skip waits. When generation
--     reaches its date (in date order, like any occurrence) it takes the turn
--     exactly as a Chore would, moves next_position on, and creates no Chore.
--     Until then it can be undone. One whose date passes ungenerated (the
--     Schedule was paused, or the Household archived) expires, taking no turn.
--   - A Chore already on the board: removed (soft-deleted, so its slot is
--     kept) and logged. Its turn was taken when it was made, so later turns
--     don't move. Completed and exchanged (accepted swap or cover) Chores
--     can't be skipped; a pending request on it is cancelled only when the
--     caller confirms (skip_cancels_requests otherwise). Restoring the Chore
--     (restore_chore or unskip_occurrence) undoes the skip.
-- * Pausing generates nothing (due_occurrences ignores the Schedule), so the
--   next turn is frozen. Chores already on the board stay. Resuming moves
--   generate_from to the Household's today: dates that passed meanwhile are
--   never generated. Stopping still works on a paused Schedule.
-- * skip_occurrence, unskip_occurrence, pause_schedule and resume_schedule act
--   through private.act_as_pro (one Household lock serialises them with
--   generation). Generation itself is never gated.
-- Decided with Codex (gpt-6.3-astra) where the spec left room.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

alter table public.schedules
  add column paused_at timestamptz,
  add column paused_by uuid,
  add constraint schedules_pauser_fk foreign key (household_id, paused_by)
    references public.members (household_id, id) deferrable initially deferred;

create table public.schedule_skips (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  schedule_id uuid not null,
  -- The occurrence's original date (chores.occurrence_on for a Chore on the board).
  occurrence_on date not null,
  -- The Chore the skip took off the board; null for a future occurrence.
  chore_id uuid,
  -- When the skip took its turn: at skip time for a Chore on the board, when
  -- generation reached the date otherwise. Null: still waiting (or expired).
  consumed_at timestamptz,
  -- Whose turn generation gave the skipped date (null: nobody was available,
  -- or the skip removed a Chore, whose turn was taken when it was made).
  turn_member_id uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint schedule_skips_one_per_occurrence unique (schedule_id, occurrence_on),
  constraint schedule_skips_chore_consumed check (chore_id is null or consumed_at is not null),
  constraint schedule_skips_schedule_fk foreign key (household_id, schedule_id)
    references public.schedules (household_id, id) on delete cascade,
  constraint schedule_skips_chore_fk foreign key (household_id, chore_id)
    references public.chores (household_id, id) on delete cascade,
  constraint schedule_skips_creator_fk foreign key (household_id, created_by)
    references public.members (household_id, id) deferrable initially deferred,
  constraint schedule_skips_turn_member_fk foreign key (household_id, turn_member_id)
    references public.members (household_id, id) deferrable initially deferred
);
create index schedule_skips_household_idx on public.schedule_skips (household_id);
comment on table public.schedule_skips is
  'Skipped Schedule occurrences: each consumes its turn and is never generated (S5-T6).';

alter table public.schedule_skips enable row level security;
create policy schedule_skips_select on public.schedule_skips
  for select to authenticated using (public.can_see_household(household_id));
revoke all on public.schedule_skips from anon, authenticated;
grant select on public.schedule_skips to authenticated;

insert into public.activity_kinds (kind) values
  ('occurrence_skipped'), ('occurrence_unskipped'), ('schedule_paused'), ('schedule_resumed')
on conflict do nothing;

-- Restoring a Chore a skip removed undoes the skip (whoever restores it).
create function private.chore_restore_unskips()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.schedule_skips where chore_id = new.id;
  return new;
end;
$$;

create trigger chores_restore_unskips
  after update of deleted_at on public.chores
  for each row when (old.deleted_at is not null and new.deleted_at is null and new.schedule_id is not null)
  execute function private.chore_restore_unskips();

-- ---------------------------------------------------------------------------
-- Generation
-- ---------------------------------------------------------------------------

-- #46's, plus: paused Schedules have nothing due, and a skip whose turn was
-- taken counts as an occurrence already made (nothing on or before it is due
-- again). A waiting skip's date is due: generation takes its turn.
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
  where s.household_id = p_household and s.stopped_at is null and s.paused_at is null
    and private.schedule_occurs_on(s.starts_on, s.weekdays, s.interval_weeks, d.day::date)
    and not exists (
      select 1 from public.chores c where c.schedule_id = s.id and c.occurrence_on >= d.day::date
    )
    and not exists (
      select 1 from public.schedule_skips k
      where k.schedule_id = s.id and k.consumed_at is not null and k.occurrence_on >= d.day::date
    )
  order by d.day, s.id;
$$;

-- Spec 4's, plus: a skipped date takes its turn (moving next_position on as a
-- Chore would) and creates no Chore. Returns {created, more}; skipped dates
-- aren't counted in created but do count towards p_limit.
create or replace function private.generate_schedules(p_household uuid, p_today date, p_limit integer default 50)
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
  v_done integer := 0;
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
    if v_done >= p_limit then
      v_more := true;
      exit;
    end if;
    select * into v_schedule from public.schedules where id = v_due.schedule_id;
    v_member := null;
    v_next := v_schedule.next_position;
    select p.member_id, p.next_position into v_member, v_next
    from private.rotation_pick(v_schedule.id, v_schedule.next_position, v_due.occurrence_on) p;

    if exists (
      select 1 from public.schedule_skips k
      where k.schedule_id = v_schedule.id and k.occurrence_on = v_due.occurrence_on and k.consumed_at is null
    ) then
      update public.schedule_skips set consumed_at = now(), turn_member_id = v_member
      where schedule_id = v_schedule.id and occurrence_on = v_due.occurrence_on;
      if v_member is not null then
        update public.schedules set next_position = v_next where id = v_schedule.id;
      end if;
      v_done := v_done + 1;
      continue;
    end if;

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
    v_done := v_done + 1;
  end loop;

  return jsonb_build_object('created', v_created, 'more', v_more);
end;
$$;

-- ---------------------------------------------------------------------------
-- Previews
-- ---------------------------------------------------------------------------

-- private.simulate_turns, plus: a date in p_skipped takes its turn the same
-- way and is marked {date, member_id, skipped: true}.
create function private.simulate_schedule_turns(
  p_members uuid[], p_positions integer[], p_next integer, p_dates date[], p_skipped date[]
)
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
  v_turn jsonb;
  v_turns jsonb := '[]';
begin
  foreach v_date in array coalesce(p_dates, '{}') loop
    v_member := null;
    select p.member_id, p.next_position into v_member, v_after
    from private.pick_turn(p_members, p_positions, v_next, v_date) p;
    if v_member is not null then
      v_next := v_after;
    end if;
    v_turn := jsonb_build_object('date', v_date, 'member_id', v_member);
    if v_date = any (coalesce(p_skipped, '{}')) then
      v_turn := v_turn || jsonb_build_object('skipped', true);
    end if;
    v_turns := v_turns || v_turn;
  end loop;
  return v_turns;
end;
$$;

-- #46's, plus: a paused Schedule previews nothing ([]), and waiting skips take
-- their turns. After Next week it lists p_count turns that will happen, with
-- any skipped dates among them marked skipped.
create or replace function public.schedule_previews(p_household uuid, p_today date, p_count integer default 3)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date;
  v_window_start date;
  v_window_end date;
  v_count integer := least(greatest(coalesce(p_count, 3), 1), 20);
  v_schedule public.schedules;
  v_from date;
  v_pending integer;
  v_skipped date[];
  v_slots record;
  v_turns jsonb;
  v_result jsonb := '{}';
begin
  if not public.can_see_household(p_household) then
    raise exception 'not_allowed';
  end if;
  v_today := private.chore_today(p_household, p_today);
  v_window_start := private.week_start(v_today);
  v_window_end := v_window_start + 13;
  for v_schedule in
    select * from public.schedules where household_id = p_household and stopped_at is null order by created_at
  loop
    if v_schedule.paused_at is not null then
      v_result := v_result || jsonb_build_object(v_schedule.id, '[]'::jsonb);
      continue;
    end if;
    -- Where generation carries on (private.due_occurrences): after the latest
    -- occurrence it made or skipped, never before the window, starts_on or generate_from.
    v_from := greatest(
      v_window_start, v_schedule.generate_from,
      coalesce((select max(c.occurrence_on) + 1 from public.chores c where c.schedule_id = v_schedule.id), v_window_start),
      coalesce((select max(k.occurrence_on) + 1 from public.schedule_skips k
                where k.schedule_id = v_schedule.id and k.consumed_at is not null), v_window_start));
    select count(*) into v_pending
    from private.schedule_dates(v_schedule.starts_on, v_schedule.weekdays, v_schedule.interval_weeks, v_from, 14) d
    where d <= v_window_end;
    v_skipped := array(
      select k.occurrence_on from public.schedule_skips k
      where k.schedule_id = v_schedule.id and k.consumed_at is null and k.occurrence_on >= v_from);

    select coalesce(array_agg(r.member_id order by r.position), '{}') as members,
           coalesce(array_agg(r.position order by r.position), '{}') as positions
    into v_slots
    from public.schedule_rotations r
    join public.members m on m.id = r.member_id and m.left_at is null
    where r.schedule_id = v_schedule.id;

    v_turns := private.simulate_schedule_turns(
      v_slots.members, v_slots.positions, v_schedule.next_position,
      array(select private.schedule_dates(v_schedule.starts_on, v_schedule.weekdays, v_schedule.interval_weeks,
                                          v_from, v_pending + v_count + cardinality(v_skipped))),
      v_skipped);
    -- Only the turns after Next week (the board shows the window's): p_count
    -- that happen, and the skipped dates before the last of them.
    v_result := v_result || jsonb_build_object(v_schedule.id, coalesce(
      (select jsonb_agg(t.turn order by t.day)
       from (
         select x.turn, (x.turn ->> 'date')::date as day, x.skipped,
                count(*) filter (where not x.skipped) over (order by (x.turn ->> 'date')::date) as happening
         from (
           select e as turn, coalesce((e ->> 'skipped')::boolean, false) as skipped
           from jsonb_array_elements(v_turns) e
           where (e ->> 'date')::date > v_window_end
         ) x
       ) t
       where (not t.skipped and t.happening <= v_count) or (t.skipped and t.happening < v_count)), '[]'));
  end loop;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Skip
-- ---------------------------------------------------------------------------

-- p_schedule of the actor's Household, or schedule_not_found.
create function private.household_schedule(p_household uuid, p_schedule uuid)
returns public.schedules
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_schedule public.schedules;
begin
  select * into v_schedule from public.schedules where id = p_schedule and household_id = p_household;
  if not found then
    raise exception 'schedule_not_found';
  end if;
  return v_schedule;
end;
$$;

-- Skips p_schedule's occurrence on p_occurrence_on (its original date), today
-- or later and within a year. With a Chore on the board for it, that Chore is
-- removed (unless done or exchanged); a pending request on it is cancelled
-- only when p_cancel_requests. Otherwise the skip waits for generation to
-- reach it. Any current Member of a Pro Household. Returns {chore_id} (the
-- Chore removed, or null).
-- Codes: schedule_not_found, schedule_stopped, invalid_occurrence,
-- occurrence_skipped, chore_deleted, chore_done, chore_exchanged,
-- skip_cancels_requests, household_archived, pro_required, invalid_today.
create function public.skip_occurrence(
  p_actor uuid,
  p_today date,
  p_schedule uuid,
  p_occurrence_on date,
  p_cancel_requests boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as_pro(p_actor);
  v_schedule public.schedules := private.household_schedule(v_actor.household_id, p_schedule);
  v_today date;
  v_before public.chores;
  v_after public.chores;
begin
  v_today := private.chore_today(v_actor.household_id, p_today);
  if v_schedule.stopped_at is not null then
    raise exception 'schedule_stopped';
  end if;
  if p_occurrence_on is null or p_occurrence_on < v_today or p_occurrence_on > v_today + 365
     or not private.schedule_occurs_on(v_schedule.starts_on, v_schedule.weekdays, v_schedule.interval_weeks, p_occurrence_on) then
    raise exception 'invalid_occurrence';
  end if;
  if exists (select 1 from public.schedule_skips where schedule_id = v_schedule.id and occurrence_on = p_occurrence_on) then
    raise exception 'occurrence_skipped';
  end if;

  select * into v_before from public.chores where schedule_id = v_schedule.id and occurrence_on = p_occurrence_on;
  if found then
    if v_before.deleted_at is not null then
      raise exception 'chore_deleted';
    end if;
    if v_before.done then
      raise exception 'chore_done';
    end if;
    if v_before.due_date < v_today then
      raise exception 'invalid_occurrence';
    end if;
    if exists (
      select 1 from public.swap_requests r
      where r.status = 'accepted' and (r.offered_chore_id = v_before.id or r.requested_chore_id = v_before.id)
    ) then
      raise exception 'chore_exchanged';
    end if;
    if not coalesce(p_cancel_requests, false) and exists (
      select 1 from public.swap_requests r
      where r.status = 'pending' and (r.offered_chore_id = v_before.id or r.requested_chore_id = v_before.id)
    ) then
      raise exception 'skip_cancels_requests';
    end if;

    update public.chores set deleted_at = now() where id = v_before.id returning * into v_after;
    insert into public.schedule_skips (household_id, schedule_id, occurrence_on, chore_id, consumed_at, created_by)
    values (v_actor.household_id, v_schedule.id, p_occurrence_on, v_before.id, now(), v_actor.id);
    perform private.write_activity(
      v_actor.household_id, v_actor.id, 'occurrence_skipped',
      v_actor.display_name || ' skipped ' || v_before.name || ' on ' || private.date_label(v_before.due_date)
        || ', so it''s off the board',
      p_chore => v_before.id,
      p_changes => jsonb_build_object('schedule_id', v_schedule.id, 'occurrence_on', p_occurrence_on),
      p_snapshot => to_jsonb(v_before));
    -- Cancels a pending request on it, as deleting it would.
    perform private.after_chore_change(v_actor, v_before, v_after);
    return jsonb_build_object('chore_id', v_before.id);
  end if;

  -- No Chore yet: the date must still be ahead of generation.
  if p_occurrence_on < v_schedule.generate_from
     or exists (select 1 from public.chores c where c.schedule_id = v_schedule.id and c.occurrence_on > p_occurrence_on)
     or exists (select 1 from public.schedule_skips k
                where k.schedule_id = v_schedule.id and k.consumed_at is not null and k.occurrence_on > p_occurrence_on) then
    raise exception 'invalid_occurrence';
  end if;
  insert into public.schedule_skips (household_id, schedule_id, occurrence_on, created_by)
  values (v_actor.household_id, v_schedule.id, p_occurrence_on, v_actor.id);
  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'occurrence_skipped',
    v_actor.display_name || ' skipped ' || v_schedule.name || ' on ' || private.date_label(p_occurrence_on),
    p_changes => jsonb_build_object('schedule_id', v_schedule.id, 'occurrence_on', p_occurrence_on));
  -- A date inside This week or Next week takes its turn now.
  perform private.generate_schedules(v_actor.household_id, v_today);
  return jsonb_build_object('chore_id', null);
end;
$$;

-- Undoes a skip: a waiting one (its date today or later, its turn not taken)
-- is removed; one that took a Chore off the board brings it back (as
-- restore_chore would, if it's due today or later). Any current Member of a
-- Pro Household. Codes: schedule_not_found, skip_not_found,
-- household_archived, pro_required, invalid_today.
create function public.unskip_occurrence(p_actor uuid, p_today date, p_schedule uuid, p_occurrence_on date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as_pro(p_actor);
  v_schedule public.schedules := private.household_schedule(v_actor.household_id, p_schedule);
  v_today date;
  v_skip public.schedule_skips;
  v_before public.chores;
  v_after public.chores;
begin
  v_today := private.chore_today(v_actor.household_id, p_today);
  select * into v_skip from public.schedule_skips where schedule_id = v_schedule.id and occurrence_on = p_occurrence_on;
  if not found then
    raise exception 'skip_not_found';
  end if;

  if v_skip.chore_id is null then
    if v_skip.consumed_at is not null or v_skip.occurrence_on < v_today then
      raise exception 'skip_not_found';
    end if;
    delete from public.schedule_skips where id = v_skip.id;
    perform private.write_activity(
      v_actor.household_id, v_actor.id, 'occurrence_unskipped',
      v_actor.display_name || ' undid the skip of ' || v_schedule.name || ' on ' || private.date_label(p_occurrence_on),
      p_changes => jsonb_build_object('schedule_id', v_schedule.id, 'occurrence_on', p_occurrence_on));
    perform private.generate_schedules(v_actor.household_id, v_today);
    return;
  end if;

  select * into v_before from public.chores where id = v_skip.chore_id;
  if v_before.due_date < v_today then
    raise exception 'skip_not_found';
  end if;
  -- As restore_chore: an unfinished Chore of a Former Member comes back Unassigned.
  update public.chores set
    deleted_at = null,
    assignee_id = case
      when not done and exists (select 1 from public.members m where m.id = assignee_id and m.left_at is not null)
        then null
      else assignee_id
    end
  where id = v_before.id returning * into v_after;
  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'occurrence_unskipped',
    v_actor.display_name || ' undid the skip of ' || v_after.name || ' on ' || private.date_label(v_after.due_date)
      || ', so it''s back on the board',
    p_chore => v_after.id,
    p_changes => jsonb_build_object('schedule_id', v_schedule.id, 'occurrence_on', p_occurrence_on),
    p_snapshot => to_jsonb(v_after));
  perform private.after_chore_change(v_actor, v_before, v_after);
end;
$$;

-- ---------------------------------------------------------------------------
-- Pause and resume
-- ---------------------------------------------------------------------------

-- Pauses p_schedule: nothing more is generated and its next turn waits.
-- Chores already on the board stay. Pausing a paused Schedule changes
-- nothing. Codes: schedule_not_found, schedule_stopped, household_archived,
-- pro_required.
create function public.pause_schedule(p_actor uuid, p_schedule uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as_pro(p_actor);
  v_schedule public.schedules := private.household_schedule(v_actor.household_id, p_schedule);
begin
  if v_schedule.stopped_at is not null then
    raise exception 'schedule_stopped';
  end if;
  if v_schedule.paused_at is not null then
    return;
  end if;
  update public.schedules set paused_at = now(), paused_by = v_actor.id where id = v_schedule.id;
  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'schedule_paused',
    v_actor.display_name || ' paused the Schedule for ' || v_schedule.name
      || ': no new chores until it''s resumed',
    p_changes => jsonb_build_object('schedule_id', v_schedule.id));
end;
$$;

-- Resumes p_schedule from the Household's today: dates that passed while it
-- was paused are never generated, and turns carry on from where they
-- stopped. Generates This week's and Next week's Chores at once. Resuming a
-- running Schedule changes nothing. Codes: schedule_not_found,
-- schedule_stopped, household_archived, pro_required, invalid_today.
create function public.resume_schedule(p_actor uuid, p_today date, p_schedule uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as_pro(p_actor);
  v_schedule public.schedules := private.household_schedule(v_actor.household_id, p_schedule);
  v_today date;
begin
  v_today := private.chore_today(v_actor.household_id, p_today);
  if v_schedule.stopped_at is not null then
    raise exception 'schedule_stopped';
  end if;
  if v_schedule.paused_at is null then
    return;
  end if;
  update public.schedules
  set paused_at = null, paused_by = null, generate_from = greatest(generate_from, v_today)
  where id = v_schedule.id;
  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'schedule_resumed',
    v_actor.display_name || ' resumed the Schedule for ' || v_schedule.name
      || ' from ' || private.date_label(greatest(v_schedule.generate_from, v_today)),
    p_changes => jsonb_build_object('schedule_id', v_schedule.id));
  perform private.generate_schedules(v_actor.household_id, v_today);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Realtime
-- ---------------------------------------------------------------------------

revoke execute on function public.schedule_previews(uuid, date, integer) from public, anon;
grant execute on function public.schedule_previews(uuid, date, integer) to authenticated;
revoke execute on function public.skip_occurrence(uuid, date, uuid, date, boolean) from public, anon;
grant execute on function public.skip_occurrence(uuid, date, uuid, date, boolean) to authenticated;
revoke execute on function public.unskip_occurrence(uuid, date, uuid, date) from public, anon;
grant execute on function public.unskip_occurrence(uuid, date, uuid, date) to authenticated;
revoke execute on function public.pause_schedule(uuid, uuid) from public, anon;
grant execute on function public.pause_schedule(uuid, uuid) to authenticated;
revoke execute on function public.resume_schedule(uuid, date, uuid) from public, anon;
grant execute on function public.resume_schedule(uuid, date, uuid) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

alter publication supabase_realtime add table public.schedule_skips;
