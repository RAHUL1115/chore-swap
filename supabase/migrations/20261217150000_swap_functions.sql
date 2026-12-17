-- Spec 1 Swap functions: request_swap, accept_swap, decline_swap, cancel_swap,
-- and automatic cancellation when a Chore in a pending request changes.
-- Design: docs/specs/01-database-design.md ("Later decisions": Swap functions).
-- Eligibility mirrors lib/rules/eligibility.ts; totals mirror lib/rules/preview.ts.

-- The Swap request, if it is one of p_household's, locked for the rest of the
-- transaction. Raises request_not_found otherwise. Callers hold the Household lock.
create function private.household_request(p_household uuid, p_request uuid)
returns public.swap_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.swap_requests;
begin
  select * into v_request from public.swap_requests
  where id = p_request and household_id = p_household
  for update;
  if not found then
    raise exception 'request_not_found';
  end if;
  return v_request;
end;
$$;

-- How a request reads in an Activity log summary: "Clean bathroom for Vacuum",
-- with the names as they were when it was sent.
create function private.swap_label(p_request public.swap_requests)
returns text
language sql
immutable
set search_path = ''
as $$
  select (p_request.offered_snapshot ->> 'name') || ' for ' || (p_request.requested_snapshot ->> 'name');
$$;

-- What differs between one Chore's snapshot and the Chore now:
-- {field: {when_requested, now}} for name, due_date, effort and assignee_id,
-- plus done and deleted when the Chore has been completed or deleted.
create function private.chore_differences(p_snapshot jsonb, p_chore public.chores)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(f.key, jsonb_build_object('when_requested', f.then_value, 'now', f.now_value)), '{}')
  from (
    select s.key, p_snapshot -> s.key as then_value, s.value as now_value
    from jsonb_each(private.chore_snapshot(p_chore)) s
    where (p_snapshot -> s.key) is distinct from s.value
    union all
    select 'done', 'false'::jsonb, 'true'::jsonb where p_chore.done
    union all
    select 'deleted', 'false'::jsonb, 'true'::jsonb where p_chore.deleted_at is not null
  ) f;
$$;

-- What differs between a request's terms and its two Chores now:
-- {offered: {...}, requested: {...}}, each side only when something differs.
-- Empty when the terms still hold.
create function private.request_differences(p_request public.swap_requests)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_offered public.chores;
  v_requested public.chores;
  v_result jsonb := '{}';
  v_side jsonb;
begin
  select * into v_offered from public.chores where id = p_request.offered_chore_id;
  select * into v_requested from public.chores where id = p_request.requested_chore_id;
  v_side := private.chore_differences(p_request.offered_snapshot, v_offered);
  if v_side <> '{}' then
    v_result := v_result || jsonb_build_object('offered', v_side);
  end if;
  v_side := private.chore_differences(p_request.requested_snapshot, v_requested);
  if v_side <> '{}' then
    v_result := v_result || jsonb_build_object('requested', v_side);
  end if;
  return v_result;
end;
$$;

-- Asks the Assignee of p_requested_chore to swap it for the acting Member's
-- p_offered_chore. Both must be unfinished, not deleted, assigned to different
-- Members, due in the same week, and in no pending request on either side.
-- Overdue Chores and uneven Effort are allowed. Returns the request id.
create function public.request_swap(
  p_actor uuid,
  p_offered_chore uuid,
  p_requested_chore uuid,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_offered public.chores := private.household_chore(v_actor.household_id, p_offered_chore);
  v_requested public.chores := private.household_chore(v_actor.household_id, p_requested_chore);
  v_recipient public.members;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_request public.swap_requests;
begin
  if v_offered.id = v_requested.id then
    raise exception 'same_chore';
  end if;
  if v_offered.assignee_id is distinct from v_actor.id then
    raise exception 'not_assignee';
  end if;
  if v_requested.assignee_id is null then
    raise exception 'chore_unassigned';
  end if;
  if v_requested.assignee_id = v_actor.id then
    raise exception 'same_assignee';
  end if;
  if v_offered.done or v_requested.done then
    raise exception 'chore_done';
  end if;
  if private.week_start(v_offered.due_date) <> private.week_start(v_requested.due_date) then
    raise exception 'different_weeks';
  end if;
  if exists (
    select 1 from public.swap_requests r
    where r.status = 'pending'
      and (r.offered_chore_id in (v_offered.id, v_requested.id)
           or r.requested_chore_id in (v_offered.id, v_requested.id))
  ) then
    raise exception 'chore_in_pending_request';
  end if;
  if char_length(v_note) > 200 then
    raise exception 'invalid_note';
  end if;

  v_recipient := private.household_member(v_actor.household_id, v_requested.assignee_id);

  insert into public.swap_requests (
    household_id, sender_id, recipient_id, offered_chore_id, requested_chore_id,
    offered_snapshot, requested_snapshot, note
  ) values (
    v_actor.household_id, v_actor.id, v_recipient.id, v_offered.id, v_requested.id,
    private.chore_snapshot(v_offered), private.chore_snapshot(v_requested), v_note
  )
  returning * into v_request;

  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'swap_requested',
    v_actor.display_name || ' asked ' || v_recipient.display_name || ' to swap '
      || private.swap_label(v_request),
    p_chore => v_offered.id,
    p_request => v_request.id);
  return v_request.id;
end;
$$;

-- The recipient accepts. Never raises except not_allowed / request_not_found /
-- not_recipient; otherwise returns one of:
--   {status: 'accepted', totals}        both Assignees swapped, logged
--   {status: 'stale', changed}          terms differ from the Chores now; nothing moves
--   {status: 'already_accepted', totals} a repeat; nothing written
--   {status: 'cancelled' | 'declined', reason}  the earlier outcome stands
create function public.accept_swap(p_actor uuid, p_request uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_request public.swap_requests := private.household_request(v_actor.household_id, p_request);
  v_changed jsonb;
  v_week date;
  v_sender public.members;
  v_totals jsonb;
  v_sender_before int;
  v_recipient_before int;
begin
  if v_request.recipient_id <> v_actor.id then
    raise exception 'not_recipient';
  end if;
  if v_request.status = 'accepted' then
    return jsonb_build_object('status', 'already_accepted', 'totals', v_request.totals);
  end if;
  if v_request.status <> 'pending' then
    return jsonb_build_object('status', v_request.status, 'reason', v_request.cancel_reason);
  end if;

  v_changed := private.request_differences(v_request);
  if v_changed <> '{}' then
    return jsonb_build_object('status', 'stale', 'changed', v_changed);
  end if;

  -- Both Chores are due in the same week (checked when sent, unchanged since).
  v_week := (v_request.offered_snapshot ->> 'due_date')::date;
  v_sender_before := private.weekly_total(v_request.sender_id, v_week);
  v_recipient_before := private.weekly_total(v_request.recipient_id, v_week);

  update public.chores set assignee_id = v_request.recipient_id where id = v_request.offered_chore_id;
  update public.chores set assignee_id = v_request.sender_id where id = v_request.requested_chore_id;

  v_totals := jsonb_build_object(
    'sender', jsonb_build_object('before', v_sender_before,
                                 'after', private.weekly_total(v_request.sender_id, v_week)),
    'recipient', jsonb_build_object('before', v_recipient_before,
                                    'after', private.weekly_total(v_request.recipient_id, v_week)));

  update public.swap_requests
  set status = 'accepted', totals = v_totals, resolved_at = now(), resolved_by = v_actor.id
  where id = v_request.id;

  select * into v_sender from public.members where id = v_request.sender_id;
  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'swap_accepted',
    v_actor.display_name || ' accepted ' || v_sender.display_name || '''s swap: '
      || private.swap_label(v_request),
    p_chore => v_request.offered_chore_id,
    p_request => v_request.id,
    p_changes => jsonb_build_object(
      v_request.offered_snapshot ->> 'name',
        jsonb_build_object('assignee_id', jsonb_build_object('old', v_request.sender_id, 'new', v_request.recipient_id)),
      v_request.requested_snapshot ->> 'name',
        jsonb_build_object('assignee_id', jsonb_build_object('old', v_request.recipient_id, 'new', v_request.sender_id))));

  return jsonb_build_object('status', 'accepted', 'totals', v_totals);
end;
$$;

-- The recipient declines (not_recipient otherwise). Nothing moves. On a
-- request that is no longer pending it does nothing.
create function public.decline_swap(p_actor uuid, p_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_request public.swap_requests := private.household_request(v_actor.household_id, p_request);
  v_sender public.members;
begin
  if v_request.recipient_id <> v_actor.id then
    raise exception 'not_recipient';
  end if;
  if v_request.status <> 'pending' then
    return;
  end if;

  update public.swap_requests
  set status = 'declined', resolved_at = now(), resolved_by = v_actor.id
  where id = v_request.id;

  select * into v_sender from public.members where id = v_request.sender_id;
  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'swap_declined',
    v_actor.display_name || ' declined ' || v_sender.display_name || '''s swap: '
      || private.swap_label(v_request),
    p_chore => v_request.offered_chore_id,
    p_request => v_request.id);
end;
$$;

-- The sender withdraws their request (not_sender otherwise), with reason
-- sender_cancelled. On a request that is no longer pending it does nothing.
create function public.cancel_swap(p_actor uuid, p_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_request public.swap_requests := private.household_request(v_actor.household_id, p_request);
begin
  if v_request.sender_id <> v_actor.id then
    raise exception 'not_sender';
  end if;
  if v_request.status <> 'pending' then
    return;
  end if;

  update public.swap_requests
  set status = 'cancelled', cancel_reason = 'sender_cancelled', resolved_at = now(), resolved_by = v_actor.id
  where id = v_request.id;

  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'swap_cancelled',
    v_actor.display_name || ' cancelled the swap request: ' || private.swap_label(v_request),
    p_chore => v_request.offered_chore_id,
    p_request => v_request.id);
end;
$$;

-- Automatic cancellation (decision B). Replaces T4's stub; edit_chore,
-- delete_chore and set_done call it after their change and log entry.
-- Deleting → chore_deleted; completing → chore_completed; a change to name,
-- due date or Effort → chore_edited. Room, notes and undo leave the request
-- alone, and undo never brings a cancelled request back. changed_fields holds
-- what differs from the request's terms ({offered|requested: {field:
-- {when_requested, now}}}). Logged with the Member who made the change.
create or replace function private.after_chore_change(
  p_actor public.members,
  p_before public.chores,
  p_after public.chores
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text;
  v_verb text;
  v_request public.swap_requests;
  v_sender public.members;
  v_changed jsonb;
begin
  if p_after.deleted_at is not null and p_before.deleted_at is null then
    v_reason := 'chore_deleted';
    v_verb := ' deleted ';
  elsif p_after.done and not p_before.done then
    v_reason := 'chore_completed';
    v_verb := ' completed ';
  elsif p_after.name is distinct from p_before.name
     or p_after.due_date is distinct from p_before.due_date
     or p_after.effort is distinct from p_before.effort then
    v_reason := 'chore_edited';
    v_verb := ' edited ';
  else
    return;
  end if;

  select * into v_request from public.swap_requests
  where household_id = p_after.household_id
    and status = 'pending'
    and (offered_chore_id = p_after.id or requested_chore_id = p_after.id)
  for update;
  if not found then
    return;
  end if;

  v_changed := nullif(private.request_differences(v_request), '{}');
  update public.swap_requests
  set status = 'cancelled', cancel_reason = v_reason, changed_fields = v_changed,
      resolved_at = now(), resolved_by = p_actor.id
  where id = v_request.id;

  select * into v_sender from public.members where id = v_request.sender_id;
  perform private.write_activity(
    p_actor.household_id, p_actor.id, 'swap_cancelled',
    v_sender.display_name || '''s swap was cancelled because ' || p_actor.display_name
      || v_verb || p_before.name || ': ' || private.swap_label(v_request),
    p_chore => p_after.id,
    p_request => v_request.id);
end;
$$;

revoke execute on function public.request_swap(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.request_swap(uuid, uuid, uuid, text) to authenticated;
revoke execute on function public.accept_swap(uuid, uuid) from public, anon;
grant execute on function public.accept_swap(uuid, uuid) to authenticated;
revoke execute on function public.decline_swap(uuid, uuid) from public, anon;
grant execute on function public.decline_swap(uuid, uuid) to authenticated;
revoke execute on function public.cancel_swap(uuid, uuid) from public, anon;
grant execute on function public.cancel_swap(uuid, uuid) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
