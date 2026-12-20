-- S5-T5 (#46) fix, from Codex's review: schedule_previews started after Next
-- week from the stored next_position, ignoring occurrences in the window not
-- generated yet (a batch ran out, nobody has loaded the board), whose turns
-- come first. It now simulates from the Schedule's next ungenerated
-- occurrence in the window, as generation will take them, and returns the
-- ones after Next week. No longer capped at 200 Schedules.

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
    -- Where generation carries on (private.due_occurrences): after the latest
    -- occurrence it made, never before the window, starts_on or generate_from.
    v_from := greatest(
      v_window_start, v_schedule.generate_from,
      coalesce((select max(c.occurrence_on) + 1 from public.chores c where c.schedule_id = v_schedule.id), v_window_start));
    select count(*) into v_pending
    from private.schedule_dates(v_schedule.starts_on, v_schedule.weekdays, v_schedule.interval_weeks, v_from, 14) d
    where d <= v_window_end;

    select coalesce(array_agg(r.member_id order by r.position), '{}') as members,
           coalesce(array_agg(r.position order by r.position), '{}') as positions
    into v_slots
    from public.schedule_rotations r
    join public.members m on m.id = r.member_id and m.left_at is null
    where r.schedule_id = v_schedule.id;

    v_turns := private.simulate_turns(
      v_slots.members, v_slots.positions, v_schedule.next_position,
      array(select private.schedule_dates(v_schedule.starts_on, v_schedule.weekdays, v_schedule.interval_weeks,
                                          v_from, v_pending + v_count)));
    -- Only the turns after Next week: the board shows the window's.
    v_result := v_result || jsonb_build_object(v_schedule.id, coalesce(
      (select jsonb_agg(t order by (t ->> 'date')) from jsonb_array_elements(v_turns) t
       where (t ->> 'date')::date > v_window_end), '[]'));
  end loop;
  return v_result;
end;
$$;
