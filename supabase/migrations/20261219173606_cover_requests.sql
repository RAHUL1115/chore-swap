-- Spec 4 (S4-T7) Cover requests: an Assignee asks one other active Member to
-- take over one unfinished Chore, with nothing in return.
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions: Cover requests").
--
-- A Cover request is a row of public.swap_requests with kind = 'cover' and no
-- requested Chore, so it shares with Swap requests: the one-pending-request
-- rule (the partial unique index on offered_chore_id plus the explicit check
-- under the Household lock), the Activity log's request_id foreign key, RLS
-- and the Realtime publication. Its own functions are request_cover,
-- accept_cover, decline_cover and cancel_cover; the Swap functions refuse a
-- Cover request (request_not_found) and vice versa. Mirrors lib/rules/cover.ts.

alter table public.swap_requests
  add column kind text not null default 'swap' check (kind in ('swap', 'cover'));
alter table public.swap_requests alter column requested_chore_id drop not null;
alter table public.swap_requests alter column requested_snapshot drop not null;
alter table public.swap_requests
  add constraint swap_requests_kind_shape check (
    (kind = 'swap') = (requested_chore_id is not null)
    and (requested_chore_id is null) = (requested_snapshot is null)
  );
comment on column public.swap_requests.kind is
  'swap: two Chores change Assignees. cover: the recipient takes over offered_chore_id; requested_* are null.';

insert into public.activity_kinds (kind) values
  ('cover_requested'), ('cover_accepted'), ('cover_declined'), ('cover_cancelled')
on conflict do nothing;

-- The request of p_kind, locked; request_not_found for any other (or another kind).
create function private.household_request_of(p_household uuid, p_request uuid, p_kind text)
returns public.swap_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.swap_requests := private.household_request(p_household, p_request);
begin
  if v_request.kind <> p_kind then
    raise exception 'request_not_found';
  end if;
  return v_request;
end;
$$;

-- Tells one Member, if they have an Account (Demo members don't), about a request.
create function private.notify_member(p_member uuid, p_kind text, p_summary text, p_activity bigint, p_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members;
begin
  select * into v_member from public.members where id = p_member;
  if v_member.account_id is not null and v_member.left_at is null then
    perform private.notify(v_member.household_id, v_member.account_id, p_kind, p_summary, p_activity,
                           jsonb_build_object('request_id', p_request));
  end if;
end;
$$;

-- A Cover request has no requested side.
create or replace function private.request_differences(p_request public.swap_requests)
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
  v_side := private.chore_differences(p_request.offered_snapshot, v_offered);
  if v_side <> '{}' then
    v_result := v_result || jsonb_build_object('offered', v_side);
  end if;
  if p_request.requested_chore_id is not null then
    select * into v_requested from public.chores where id = p_request.requested_chore_id;
    v_side := private.chore_differences(p_request.requested_snapshot, v_requested);
    if v_side <> '{}' then
      v_result := v_result || jsonb_build_object('requested', v_side);
    end if;
  end if;
  return v_result;
end;
$$;

-- Asks p_recipient, another active Member, to take over p_chore. Only its
-- Assignee asks (not_assignee), for unfinished work (chore_done), in no
-- pending request of either kind (chore_in_pending_request). Overdue Chores
-- are allowed. Returns the request id.
create function public.request_cover(
  p_actor uuid,
  p_chore uuid,
  p_recipient uuid,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_chore public.chores := private.household_chore(v_actor.household_id, p_chore);
  v_recipient public.members;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_request public.swap_requests;
  v_summary text;
  v_activity bigint;
begin
  if v_chore.assignee_id is distinct from v_actor.id then
    raise exception 'not_assignee';
  end if;
  if p_recipient = v_actor.id then
    raise exception 'same_member';
  end if;
  select * into v_recipient from public.members
  where id = p_recipient and household_id = v_actor.household_id and left_at is null;
  if not found then
    raise exception 'invalid_recipient';
  end if;
  if v_chore.done then
    raise exception 'chore_done';
  end if;
  if exists (
    select 1 from public.swap_requests r
    where r.status = 'pending'
      and (r.offered_chore_id = v_chore.id or r.requested_chore_id = v_chore.id)
  ) then
    raise exception 'chore_in_pending_request';
  end if;
  if char_length(v_note) > 200 then
    raise exception 'invalid_note';
  end if;

  insert into public.swap_requests (
    household_id, kind, sender_id, recipient_id, offered_chore_id, offered_snapshot, note
  ) values (
    v_actor.household_id, 'cover', v_actor.id, v_recipient.id, v_chore.id,
    private.chore_snapshot(v_chore), v_note
  )
  returning * into v_request;

  v_summary := v_actor.display_name || ' asked ' || v_recipient.display_name || ' to cover ' || v_chore.name;
  v_activity := private.write_activity(
    v_actor.household_id, v_actor.id, 'cover_requested', v_summary,
    p_chore => v_chore.id, p_request => v_request.id);
  perform private.notify_member(v_recipient.id, 'cover_requested', v_summary, v_activity, v_request.id);
  return v_request.id;
end;
$$;

-- The recipient accepts. Never raises except not_allowed / request_not_found /
-- not_recipient; otherwise returns one of:
--   {status: 'accepted', totals}         the recipient is now the Assignee, logged
--   {status: 'stale', changed}           the Chore differs from the terms; nothing moves
--   {status: 'already_accepted', totals} a repeat; nothing written
--   {status: 'cancelled' | 'declined', reason}  the earlier outcome stands
create function public.accept_cover(p_actor uuid, p_request uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_request public.swap_requests := private.household_request_of(v_actor.household_id, p_request, 'cover');
  v_changed jsonb;
  v_week date;
  v_sender public.members;
  v_totals jsonb;
  v_sender_before int;
  v_recipient_before int;
  v_summary text;
  v_activity bigint;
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

  v_week := (v_request.offered_snapshot ->> 'due_date')::date;
  v_sender_before := private.weekly_total(v_request.sender_id, v_week);
  v_recipient_before := private.weekly_total(v_request.recipient_id, v_week);

  update public.chores set assignee_id = v_request.recipient_id where id = v_request.offered_chore_id;

  v_totals := jsonb_build_object(
    'sender', jsonb_build_object('before', v_sender_before,
                                 'after', private.weekly_total(v_request.sender_id, v_week)),
    'recipient', jsonb_build_object('before', v_recipient_before,
                                    'after', private.weekly_total(v_request.recipient_id, v_week)));

  update public.swap_requests
  set status = 'accepted', totals = v_totals, resolved_at = now(), resolved_by = v_actor.id
  where id = v_request.id;

  select * into v_sender from public.members where id = v_request.sender_id;
  v_summary := v_actor.display_name || ' accepted ' || v_sender.display_name || '''s cover request: '
    || (v_request.offered_snapshot ->> 'name');
  v_activity := private.write_activity(
    v_actor.household_id, v_actor.id, 'cover_accepted', v_summary,
    p_chore => v_request.offered_chore_id,
    p_request => v_request.id,
    p_changes => jsonb_build_object(
      'assignee_id', jsonb_build_object('old', v_request.sender_id, 'new', v_request.recipient_id)));
  perform private.notify_member(v_sender.id, 'cover_accepted', v_summary, v_activity, v_request.id);

  return jsonb_build_object('status', 'accepted', 'totals', v_totals);
end;
$$;

-- The recipient declines (not_recipient otherwise). Nothing moves. On a
-- request that is no longer pending it does nothing.
create function public.decline_cover(p_actor uuid, p_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_request public.swap_requests := private.household_request_of(v_actor.household_id, p_request, 'cover');
  v_sender public.members;
  v_summary text;
  v_activity bigint;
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
  v_summary := v_actor.display_name || ' declined ' || v_sender.display_name || '''s cover request: '
    || (v_request.offered_snapshot ->> 'name');
  v_activity := private.write_activity(
    v_actor.household_id, v_actor.id, 'cover_declined', v_summary,
    p_chore => v_request.offered_chore_id, p_request => v_request.id);
  perform private.notify_member(v_sender.id, 'cover_declined', v_summary, v_activity, v_request.id);
end;
$$;

-- The sender withdraws (not_sender otherwise), with reason sender_cancelled.
-- On a request that is no longer pending it does nothing.
create function public.cancel_cover(p_actor uuid, p_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_request public.swap_requests := private.household_request_of(v_actor.household_id, p_request, 'cover');
  v_summary text;
  v_activity bigint;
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

  v_summary := v_actor.display_name || ' cancelled the cover request: ' || (v_request.offered_snapshot ->> 'name');
  v_activity := private.write_activity(
    v_actor.household_id, v_actor.id, 'cover_cancelled', v_summary,
    p_chore => v_request.offered_chore_id, p_request => v_request.id);
  perform private.notify_member(v_request.recipient_id, 'cover_cancelled', v_summary, v_activity, v_request.id);
end;
$$;

-- The Swap functions answer only Swap requests: same bodies as
-- 20261217150000_swap_functions.sql, looking the request up by kind.
create or replace function public.accept_swap(p_actor uuid, p_request uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_request public.swap_requests := private.household_request_of(v_actor.household_id, p_request, 'swap');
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

create or replace function public.decline_swap(p_actor uuid, p_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_request public.swap_requests := private.household_request_of(v_actor.household_id, p_request, 'swap');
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

create or replace function public.cancel_swap(p_actor uuid, p_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_request public.swap_requests := private.household_request_of(v_actor.household_id, p_request, 'swap');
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

-- Automatic cancellation, now for both kinds (same rules as Swap requests:
-- deletion, completion, or a change to name, due date or Effort; Room, notes
-- and undo leave the request alone). A cancelled Cover request is logged as
-- cover_cancelled, and its sender and recipient are told (except the Member
-- who made the change).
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
  v_summary text;
  v_activity bigint;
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
  if v_request.kind = 'cover' then
    v_summary := v_sender.display_name || '''s cover request was cancelled because ' || p_actor.display_name
      || v_verb || p_before.name || ': ' || (v_request.offered_snapshot ->> 'name');
    v_activity := private.write_activity(
      p_actor.household_id, p_actor.id, 'cover_cancelled', v_summary,
      p_chore => p_after.id, p_request => v_request.id);
    if v_request.sender_id <> p_actor.id then
      perform private.notify_member(v_request.sender_id, 'cover_cancelled', v_summary, v_activity, v_request.id);
    end if;
    if v_request.recipient_id <> p_actor.id then
      perform private.notify_member(v_request.recipient_id, 'cover_cancelled', v_summary, v_activity, v_request.id);
    end if;
  else
    perform private.write_activity(
      p_actor.household_id, p_actor.id, 'swap_cancelled',
      v_sender.display_name || '''s swap was cancelled because ' || p_actor.display_name
        || v_verb || p_before.name || ': ' || private.swap_label(v_request),
      p_chore => p_after.id,
      p_request => v_request.id);
  end if;
end;
$$;

revoke execute on function public.request_cover(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.request_cover(uuid, uuid, uuid, text) to authenticated;
revoke execute on function public.accept_cover(uuid, uuid) from public, anon;
grant execute on function public.accept_cover(uuid, uuid) to authenticated;
revoke execute on function public.decline_cover(uuid, uuid) from public, anon;
grant execute on function public.decline_cover(uuid, uuid) to authenticated;
revoke execute on function public.cancel_cover(uuid, uuid) from public, anon;
grant execute on function public.cancel_cover(uuid, uuid) to authenticated;
revoke execute on function public.accept_swap(uuid, uuid) from public, anon;
grant execute on function public.accept_swap(uuid, uuid) to authenticated;
revoke execute on function public.decline_swap(uuid, uuid) from public, anon;
grant execute on function public.decline_swap(uuid, uuid) to authenticated;
revoke execute on function public.cancel_swap(uuid, uuid) from public, anon;
grant execute on function public.cancel_swap(uuid, uuid) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
