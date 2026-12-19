-- Spec 4, S4-T4: leave, removal's effect, archive, restore and rejoin.
-- * Departure (leave_household, and a removal vote that passes) is one
--   Household transaction, private.end_membership: the leaver's pending
--   requests of both kinds are cancelled (cancel_reason 'member_left'), their
--   unfinished Chores go back to Unassigned (completed work keeps its
--   Assignee), their outstanding Invites stop working, their pending expense
--   consent proposals are withdrawn, and the membership ends (left_at), which
--   revokes reads, writes and Realtime (can_see_household / can_act_as) and
--   closes open votes. Ledger data is never touched (ADR 0002).
-- * The last departure archives the Household and gives that Member a narrow
--   right to restore it (households.restorer_id, restore_household,
--   restorable_households). Restoring reactivates the same Member.
-- * Archive and restore by vote (propose_archive / propose_restore through
--   private.open_proposal: every current Member must agree; a sole Member
--   acts alone). Archiving cancels pending requests ('household_archived'),
--   Invites, other open votes and pending expense consent proposals.
-- * An archived Household is paused: no Chore writes, new requests, Invites,
--   renames, time zone or currency changes, new expenses or expense edits
--   (reversal stays allowed), and no votes but restore. Enforced by triggers,
--   so every writing function (and later ones, e.g. schedule generation)
--   gets it; the error is household_archived.
-- * Former Members are never a new Assignee or request recipient
--   (private.household_member now requires an active Member).
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions: leave, archive and restore").

-- ---------------------------------------------------------------------------
-- Archive state
-- ---------------------------------------------------------------------------

alter table public.households
  add column archived_at timestamptz,
  -- The last Member, when their departure archived the Household: only they
  -- may restore it alone (restore_household). Null otherwise.
  add column restorer_id uuid,
  add constraint households_restorer_archived check (restorer_id is null or archived_at is not null),
  add constraint households_restorer_member foreign key (id, restorer_id)
    references public.members (household_id, id) deferrable initially deferred;

insert into public.activity_kinds (kind) values
  ('member_left'), ('household_archived'), ('household_restored')
on conflict do nothing;

-- Raises household_archived when p_household is archived, unless the running
-- transaction is a departure or archive step (chore_swap.archive_bypass).
create function private.check_not_archived(p_household uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('chore_swap.archive_bypass', true), '') <> 'on'
     and exists (select 1 from public.households where id = p_household and archived_at is not null) then
    raise exception 'household_archived';
  end if;
end;
$$;

create function private.paused_when_archived()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_not_archived(new.household_id);
  return new;
end;
$$;

create trigger chores_paused_when_archived
  before insert or update on public.chores
  for each row execute function private.paused_when_archived();
create trigger swap_requests_paused_when_archived
  before insert on public.swap_requests
  for each row execute function private.paused_when_archived();
create trigger invites_paused_when_archived
  before insert on public.invites
  for each row execute function private.paused_when_archived();
create trigger expenses_paused_when_archived
  before insert on public.expenses
  for each row execute function private.paused_when_archived();
-- Edits pause too; a reversal (reduces what anyone owes) stays allowed.
create trigger expenses_edits_paused_when_archived
  before update on public.expenses
  for each row when (new.reversed_at is null)
  execute function private.paused_when_archived();
create trigger expense_proposals_paused_when_archived
  before insert on public.expense_proposals
  for each row execute function private.paused_when_archived();

-- Only restore votes in an archived Household.
create function private.votes_paused_when_archived()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind <> 'restore' then
    perform private.check_not_archived(new.household_id);
  end if;
  return new;
end;
$$;

create trigger proposals_paused_when_archived
  before insert on public.proposals
  for each row execute function private.votes_paused_when_archived();

-- Name, time zone and currency stay as they are while archived.
create function private.settings_paused_when_archived()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.archived_at is not null and new.archived_at is not null then
    raise exception 'household_archived';
  end if;
  return new;
end;
$$;

create trigger households_settings_paused_when_archived
  before update of name, time_zone, currency on public.households
  for each row execute function private.settings_paused_when_archived();

-- ---------------------------------------------------------------------------
-- Former Members are never a new Assignee or recipient
-- ---------------------------------------------------------------------------

-- The Member, if p_member is one of p_household's current Members; raises
-- invalid_assignee otherwise (used by add_chore, assign_chore, request_swap).
create or replace function private.household_member(p_household uuid, p_member uuid)
returns public.members
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member public.members;
begin
  select * into v_member from public.members
  where id = p_member and household_id = p_household and left_at is null;
  if not found then
    raise exception 'invalid_assignee';
  end if;
  return v_member;
end;
$$;

-- ---------------------------------------------------------------------------
-- Closing pending work requests
-- ---------------------------------------------------------------------------

-- Cancels the Household's pending Swap and Cover requests, all of them or
-- only those where p_member is sender or recipient, with p_reason
-- ('member_left' or 'household_archived'). Each is logged as swap_cancelled /
-- cover_cancelled and its current sender and recipient are told. p_actor
-- (a Member, or null) is who caused it. Returns how many.
create function private.cancel_pending_requests(
  p_household uuid,
  p_member uuid,
  p_reason text,
  p_actor uuid,
  p_because text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.swap_requests;
  v_sender public.members;
  v_summary text;
  v_activity bigint;
  v_kind text;
  v_count integer := 0;
begin
  for v_request in
    select * from public.swap_requests
    where household_id = p_household and status = 'pending'
      and (p_member is null or sender_id = p_member or recipient_id = p_member)
    order by created_at
    for update
  loop
    update public.swap_requests
    set status = 'cancelled', cancel_reason = p_reason, resolved_at = now(), resolved_by = p_actor
    where id = v_request.id;
    select * into v_sender from public.members where id = v_request.sender_id;
    if v_request.kind = 'cover' then
      v_kind := 'cover_cancelled';
      v_summary := v_sender.display_name || '''s cover request was cancelled because ' || p_because
        || ': ' || (v_request.offered_snapshot ->> 'name');
    else
      v_kind := 'swap_cancelled';
      v_summary := v_sender.display_name || '''s swap was cancelled because ' || p_because
        || ': ' || private.swap_label(v_request);
    end if;
    v_activity := private.write_activity(p_household, p_actor, v_kind, v_summary,
      p_chore => v_request.offered_chore_id, p_request => v_request.id);
    -- notify_member skips Former Members (the leaver) and Demo members.
    perform private.notify_member(v_request.sender_id, v_kind, v_summary, v_activity, v_request.id);
    perform private.notify_member(v_request.recipient_id, v_kind, v_summary, v_activity, v_request.id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Archive and restore: the shared steps
-- ---------------------------------------------------------------------------

-- Archives p_household (already locked): pending requests, Invites, other open
-- votes and pending expense consent proposals close; history stays. p_restorer
-- is the last Member when their departure archived it. Logs household_archived.
create function private.archive_household(p_household uuid, p_actor uuid, p_restorer uuid, p_summary text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_proposal public.proposals;
  v_activity bigint;
begin
  select name into v_name from public.households where id = p_household;
  perform private.cancel_pending_requests(p_household, null, 'household_archived', p_actor,
    v_name || ' was archived');
  update public.invites set cancelled_at = now()
  where household_id = p_household and used_at is null and cancelled_at is null and expires_at > now();
  for v_proposal in
    select * from public.proposals where household_id = p_household and status = 'open' order by created_at
  loop
    perform private.close_proposal(v_proposal, 'invalidated', p_actor,
      'The vote on ' || private.proposal_phrase(v_proposal) || ' was cancelled because the Household was archived');
  end loop;
  update public.expense_proposals set status = 'withdrawn', resolved_at = now()
  where household_id = p_household and status = 'pending';

  update public.households set archived_at = now(), restorer_id = p_restorer where id = p_household;
  v_activity := private.write_activity(p_household, p_actor, 'household_archived', p_summary);
  perform private.notify_members(p_household, 'household_archived', p_summary, v_activity, p_actor);
end;
$$;

-- Restores p_household (already locked). Logs household_restored.
create function private.unarchive_household(p_household uuid, p_actor uuid, p_summary text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_activity bigint;
begin
  update public.households set archived_at = null, restorer_id = null where id = p_household;
  v_activity := private.write_activity(p_household, p_actor, 'household_restored', p_summary);
  perform private.notify_members(p_household, 'household_restored', p_summary, v_activity, p_actor);
end;
$$;

-- A passed archive or restore vote (called by private.apply_proposal).
create or replace function private.apply_archive_vote(p_proposal public.proposals)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household public.households;
begin
  select * into v_household from public.households where id = p_proposal.household_id;
  if p_proposal.kind = 'archive' and v_household.archived_at is null then
    perform private.archive_household(v_household.id, null, null,
      v_household.name || ' was archived by everyone''s agreement');
  elsif p_proposal.kind = 'restore' and v_household.archived_at is not null then
    perform private.unarchive_household(v_household.id, null,
      v_household.name || ' was restored by everyone''s agreement');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Departure
-- ---------------------------------------------------------------------------

-- Ends p_member's membership (the Household is already locked) with p_reason
-- 'left' or 'removed', in this order: pending requests of both kinds where
-- they are sender or recipient are cancelled; their unfinished Chores become
-- Unassigned; the membership ends (closing open votes, by trigger); their
-- outstanding Invites stop working; their pending expense consent proposals
-- are withdrawn. Completed work, history and the ledger stay. When nobody is
-- left, the Household archives with them as its restorer.
-- Returns {unassigned, cancelled, archived}.
drop function private.end_membership(uuid, text);
create function private.end_membership(p_member uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members;
  v_household public.households;
  v_cancelled integer;
  v_unassigned integer;
  v_archived boolean := false;
begin
  select * into v_member from public.members where id = p_member;
  if v_member.left_at is not null then
    return jsonb_build_object('unassigned', 0, 'cancelled', 0, 'archived', false);
  end if;
  select * into v_household from public.households where id = v_member.household_id;
  -- Departure is allowed from an archived Household; its own steps aren't paused.
  perform set_config('chore_swap.archive_bypass', 'on', true);

  v_cancelled := private.cancel_pending_requests(v_member.household_id, v_member.id, 'member_left', v_member.id,
    v_member.display_name || case when p_reason = 'removed' then ' was removed' else ' left' end);

  update public.chores set assignee_id = null
  where household_id = v_member.household_id and assignee_id = v_member.id and not done and deleted_at is null;
  get diagnostics v_unassigned = row_count;

  update public.members set left_at = now(), left_reason = p_reason where id = v_member.id;

  update public.invites set cancelled_at = now()
  where created_by = v_member.id and used_at is null and cancelled_at is null and expires_at > now();
  update public.expense_proposals set status = 'withdrawn', resolved_at = now()
  where payer_id = v_member.id and status = 'pending';

  if not exists (
    select 1 from public.members where household_id = v_member.household_id and left_at is null
  ) then
    if v_household.archived_at is null then
      perform private.archive_household(v_household.id, v_member.id, v_member.id,
        v_household.name || ' was archived when its last Member, ' || v_member.display_name || ', left');
    else
      update public.households set restorer_id = v_member.id where id = v_household.id;
    end if;
    v_archived := true;
  end if;

  perform set_config('chore_swap.archive_bypass', 'off', true);
  return jsonb_build_object('unassigned', v_unassigned, 'cancelled', v_cancelled, 'archived', v_archived);
end;
$$;

-- The acting Member leaves at once, whatever they owe (ADR 0002). Returns
-- {unassigned, cancelled, archived}; archived = they were the last Member.
create function public.leave_household(p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_household public.households;
  v_result jsonb;
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_real_member(p_actor);
  select * into v_household from public.households where id = v_actor.household_id;
  v_summary := v_actor.display_name || ' left ' || v_household.name;
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'member_left', v_summary);
  perform private.notify_members(v_actor.household_id, 'member_left', v_summary, v_activity, v_actor.id);
  -- The leaver too: their own record, and the signal that closes the
  -- Household in their other open tabs (notifications reach them by Account).
  perform private.notify(v_actor.household_id, v_actor.account_id, 'member_left',
    'You left ' || v_household.name, v_activity);
  v_result := private.end_membership(v_actor.id, 'left');
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Archive and restore votes
-- ---------------------------------------------------------------------------

create function public.propose_archive(p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
begin
  v_actor := private.act_as_real_member(p_actor);
  if (select archived_at from public.households where id = v_actor.household_id) is not null then
    raise exception 'already_archived';
  end if;
  return private.open_proposal(v_actor, 'archive');
end;
$$;

create function public.propose_restore(p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
begin
  v_actor := private.act_as_real_member(p_actor);
  if (select archived_at from public.households where id = v_actor.household_id) is null then
    raise exception 'not_archived';
  end if;
  return private.open_proposal(v_actor, 'restore');
end;
$$;

-- ---------------------------------------------------------------------------
-- The last Member's restoration right
-- ---------------------------------------------------------------------------

-- Archived Households the caller may restore alone: those whose last departure
-- was theirs and that nobody has rejoined. Only the id, name and when.
create function public.restorable_households()
returns table (id uuid, name text, archived_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select h.id, h.name, h.archived_at
  from public.households h
  join public.members m on m.id = h.restorer_id and m.household_id = h.id
  where m.account_id = (select auth.uid()) and h.archived_at is not null
    and not exists (select 1 from public.members a where a.household_id = h.id and a.left_at is null)
  order by h.archived_at desc
  limit 50;
$$;

-- The last Member restores the Household their departure archived and is
-- reactivated as the same Member. not_allowed for anyone else.
create function public.restore_household(p_household uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household public.households;
  v_member public.members;
begin
  if auth.uid() is null or not exists (
    select 1 from public.restorable_households() r where r.id = p_household
  ) then
    raise exception 'not_allowed';
  end if;
  v_household := private.lock_household(p_household);
  select * into v_member from public.members where id = v_household.restorer_id;
  if v_household.archived_at is null or v_member.account_id is distinct from auth.uid()
     or exists (select 1 from public.members where household_id = p_household and left_at is null) then
    raise exception 'not_allowed';
  end if;

  update public.members set left_at = null, left_reason = null where id = v_member.id;
  perform private.unarchive_household(p_household, v_member.id,
    v_member.display_name || ' restored ' || v_household.name);
  return p_household;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Realtime
-- ---------------------------------------------------------------------------

revoke execute on function public.leave_household(uuid) from public, anon;
grant execute on function public.leave_household(uuid) to authenticated;
revoke execute on function public.propose_archive(uuid) from public, anon;
grant execute on function public.propose_archive(uuid) to authenticated;
revoke execute on function public.propose_restore(uuid) from public, anon;
grant execute on function public.propose_restore(uuid) to authenticated;
revoke execute on function public.restorable_households() from public, anon;
grant execute on function public.restorable_households() to authenticated;
revoke execute on function public.restore_household(uuid) from public, anon;
grant execute on function public.restore_household(uuid) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

-- Archive state reaches open screens (households is in the publication once
-- S4-T5 adds it; add it here if not).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'households'
  ) then
    alter publication supabase_realtime add table public.households;
  end if;
end;
$$;
