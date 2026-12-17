-- Spec 1 stretch goal (T10, story 63): restore_chore.
-- Design: docs/specs/01-database-design.md, "Restore (T10)".

-- Puts a soft-deleted Chore back exactly as it was by clearing deleted_at,
-- even if its due date is now in a past week. Any Member may restore. A
-- request the deletion cancelled stays cancelled. Restoring a Chore that
-- isn't deleted does nothing and logs nothing.
create function public.restore_chore(p_actor uuid, p_chore uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_before public.chores;
  v_after public.chores;
begin
  -- Not household_chore: that helper refuses deleted Chores.
  select * into v_before from public.chores
  where id = p_chore and household_id = v_actor.household_id;
  if not found then
    raise exception 'chore_not_found';
  end if;
  if v_before.deleted_at is null then
    return;
  end if;

  update public.chores set deleted_at = null where id = v_before.id returning * into v_after;

  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'chore_restored',
    v_actor.display_name || ' restored ' || v_after.name,
    p_chore => v_after.id,
    p_snapshot => to_jsonb(v_after));
  perform private.after_chore_change(v_actor, v_before, v_after);
end;
$$;

revoke execute on function public.restore_chore(uuid, uuid) from public, anon;
grant execute on function public.restore_chore(uuid, uuid) to authenticated;
