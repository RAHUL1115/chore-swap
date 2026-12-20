-- S5-T6 (#47) fixes from Codex's review of 20261220014830_skip_and_pause.sql.
--
-- * skip_occurrence binds the caller's confirmation to what they saw: p_chore
--   is the Chore on the board for that date (null when they saw a future
--   date), and p_cancel_request the pending request they agreed to cancel.
--   A Chore made or a request replaced in between gives occurrence_changed or
--   a fresh {status: 'confirm'} instead of acting on something unseen. The
--   boolean p_cancel_requests version is dropped (never released).
-- * schedule_skips leaves the Realtime publication: Realtime can't apply RLS
--   to DELETEs, so undoing a skip would broadcast its id to every
--   subscriber. The skip, undo and restore writes all log Activity (and
--   change chores or schedules), which the app already listens to.

drop function public.skip_occurrence(uuid, date, uuid, date, boolean);

-- Skips p_schedule's occurrence on p_occurrence_on (its original date), today
-- or later and within a year. p_chore is the Chore on the board the caller
-- saw for that date (null: none); if that's no longer so, occurrence_changed.
-- With a Chore, it is removed (unless done or exchanged). A pending request on
-- it is cancelled only when p_cancel_request names it; otherwise nothing
-- changes and {status: 'confirm', request_id, request_kind} asks the caller
-- to confirm that request. Without a Chore the skip waits for generation to
-- reach it. Any current Member of a Pro Household. Returns
-- {status: 'skipped', chore_id} (the Chore removed, or null).
-- Codes: schedule_not_found, schedule_stopped, invalid_occurrence,
-- occurrence_skipped, occurrence_changed, chore_deleted, chore_done,
-- chore_exchanged, household_archived, pro_required, invalid_today.
create function public.skip_occurrence(
  p_actor uuid,
  p_today date,
  p_schedule uuid,
  p_occurrence_on date,
  p_chore uuid default null,
  p_cancel_request uuid default null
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
  v_request public.swap_requests;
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
  if v_before.id is distinct from p_chore then
    raise exception 'occurrence_changed';
  end if;
  if v_before.id is not null then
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
    -- One pending request per Chore at most.
    select * into v_request from public.swap_requests r
    where r.status = 'pending' and (r.offered_chore_id = v_before.id or r.requested_chore_id = v_before.id);
    if v_request.id is not null and v_request.id is distinct from p_cancel_request then
      return jsonb_build_object('status', 'confirm', 'request_id', v_request.id, 'request_kind', v_request.kind);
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
    return jsonb_build_object('status', 'skipped', 'chore_id', v_before.id);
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
  return jsonb_build_object('status', 'skipped', 'chore_id', null);
end;
$$;

revoke execute on function public.skip_occurrence(uuid, date, uuid, date, uuid, uuid) from public, anon;
grant execute on function public.skip_occurrence(uuid, date, uuid, date, uuid, uuid) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

alter publication supabase_realtime drop table public.schedule_skips;
