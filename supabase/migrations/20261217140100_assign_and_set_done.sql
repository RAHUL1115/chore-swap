-- Spec 1 Chore functions, part 2: assign_chore, set_done, and the single place
-- where a Chore change reaches pending Swap requests.
-- Design: docs/specs/01-database-design.md.

-- The Chore, if it is a non-deleted Chore of p_household. Raises
-- chore_not_found when it doesn't exist or is in another Household, and
-- chore_deleted when it has been deleted. Callers already hold the Household lock.
create function private.household_chore(p_household uuid, p_chore uuid)
returns public.chores
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_chore public.chores;
begin
  select * into v_chore from public.chores
  where id = p_chore and household_id = p_household;
  if not found then
    raise exception 'chore_not_found';
  end if;
  if v_chore.deleted_at is not null then
    raise exception 'chore_deleted';
  end if;
  return v_chore;
end;
$$;

-- Called by edit_chore, delete_chore and set_done after every change to a
-- Chore, with the row before and after, in the same transaction and under the
-- Household lock, after the change's own Activity log entry.
--
-- The one hook for automatic cancellation (decision B, spec 1 "A Chore changes
-- while a request is pending"): a change to name, due date or Effort, a
-- completion or a deletion cancels the Chore's pending request; Room, notes
-- and undo don't. Swap requests arrive with T5, which replaces this body.
create function private.after_chore_change(
  p_actor public.members,
  p_before public.chores,
  p_after public.chores
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Nothing to do until swap functions exist (T5).
  return;
end;
$$;

-- Assigns an Unassigned chore to a Member of the same Household. Refuses an
-- assigned Chore (already_assigned): an Assignee changes only through an
-- accepted Swap request.
create function public.assign_chore(p_actor uuid, p_chore uuid, p_assignee uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_chore public.chores := private.household_chore(v_actor.household_id, p_chore);
  v_assignee public.members;
begin
  if v_chore.assignee_id is not null then
    raise exception 'already_assigned';
  end if;
  v_assignee := private.household_member(v_actor.household_id, p_assignee);

  update public.chores set assignee_id = v_assignee.id where id = v_chore.id;

  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'chore_assigned',
    case when v_assignee.id = v_actor.id
      then v_actor.display_name || ' took ' || v_chore.name
      else v_actor.display_name || ' assigned ' || v_chore.name || ' to ' || v_assignee.display_name
    end,
    p_chore => v_chore.id,
    p_changes => jsonb_build_object('assignee_id', jsonb_build_object('old', null, 'new', v_assignee.id)));
end;
$$;

-- Sets a Chore to done or not done (the target state, so a repeat changes
-- nothing and logs nothing). Only the Assignee may do this (not_assignee).
create function public.set_done(p_actor uuid, p_chore uuid, p_done boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_before public.chores := private.household_chore(v_actor.household_id, p_chore);
  v_after public.chores;
begin
  if v_before.assignee_id is distinct from v_actor.id then
    raise exception 'not_assignee';
  end if;
  if p_done is null then
    raise exception 'not_allowed';
  end if;
  if v_before.done = p_done then
    return;
  end if;

  update public.chores set done = p_done where id = v_before.id returning * into v_after;

  perform private.write_activity(
    v_actor.household_id, v_actor.id,
    case when p_done then 'chore_done' else 'chore_undone' end,
    case when p_done
      then v_actor.display_name || ' completed ' || v_after.name
      else v_actor.display_name || ' marked ' || v_after.name || ' as not done'
    end,
    p_chore => v_after.id,
    p_changes => jsonb_build_object('done', jsonb_build_object('old', v_before.done, 'new', p_done)));
  perform private.after_chore_change(v_actor, v_before, v_after);
end;
$$;

revoke execute on function public.assign_chore(uuid, uuid, uuid) from public, anon;
grant execute on function public.assign_chore(uuid, uuid, uuid) to authenticated;
revoke execute on function public.set_done(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_done(uuid, uuid, boolean) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
