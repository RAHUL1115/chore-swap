-- Spec 1 Chore functions, part 3: edit_chore and delete_chore (soft delete).
-- Design: docs/specs/01-database-design.md.

-- How a date reads in an Activity log summary, e.g. "Wed 16 Dec".
create function private.date_label(p_day date)
returns text
language sql
immutable
set search_path = ''
as $$
  select to_char(p_day, 'Dy FMDD Mon');
$$;

-- Replaces a Chore's name, due date, Effort, Room and notes. The Assignee is
-- never changed here. A new due date must fall in This week or Next week; an
-- unchanged one is kept as it is. Logs the changed fields as old → new, and
-- logs nothing when nothing changed.
create function public.edit_chore(
  p_actor uuid,
  p_today date,
  p_chore uuid,
  p_name text,
  p_due_date date,
  p_effort integer,
  p_room text,
  p_notes text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_before public.chores;
  v_fields public.chores;
  v_after public.chores;
  v_changes jsonb := '{}';
  v_parts text[] := '{}';
begin
  perform private.check_today(p_today);
  v_before := private.household_chore(v_actor.household_id, p_chore);
  v_fields := private.clean_chore_fields(p_today, p_name, p_due_date, p_effort, p_room, p_notes,
                                         p_due_date is distinct from v_before.due_date);

  if v_fields.name is distinct from v_before.name then
    v_changes := v_changes || jsonb_build_object('name', jsonb_build_object('old', v_before.name, 'new', v_fields.name));
    v_parts := v_parts || ('name ' || v_before.name || ' → ' || v_fields.name);
  end if;
  if v_fields.due_date is distinct from v_before.due_date then
    v_changes := v_changes || jsonb_build_object('due_date', jsonb_build_object('old', v_before.due_date, 'new', v_fields.due_date));
    v_parts := v_parts || ('due date ' || private.date_label(v_before.due_date) || ' → ' || private.date_label(v_fields.due_date));
  end if;
  if v_fields.effort is distinct from v_before.effort then
    v_changes := v_changes || jsonb_build_object('effort', jsonb_build_object('old', v_before.effort, 'new', v_fields.effort));
    v_parts := v_parts || ('effort ' || v_before.effort || ' → ' || v_fields.effort);
  end if;
  if v_fields.room is distinct from v_before.room then
    v_changes := v_changes || jsonb_build_object('room', jsonb_build_object('old', v_before.room, 'new', v_fields.room));
    v_parts := v_parts || ('room ' || coalesce(v_before.room, 'none') || ' → ' || coalesce(v_fields.room, 'none'));
  end if;
  if v_fields.notes is distinct from v_before.notes then
    v_changes := v_changes || jsonb_build_object('notes', jsonb_build_object('old', v_before.notes, 'new', v_fields.notes));
    v_parts := v_parts || ('notes ' || coalesce(v_before.notes, 'none') || ' → ' || coalesce(v_fields.notes, 'none'));
  end if;

  if v_changes = '{}' then
    return;
  end if;

  update public.chores
  set name = v_fields.name, due_date = v_fields.due_date, effort = v_fields.effort,
      room = v_fields.room, notes = v_fields.notes
  where id = v_before.id
  returning * into v_after;

  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'chore_edited',
    v_actor.display_name || ' edited ' || v_before.name || ': ' || array_to_string(v_parts, '; '),
    p_chore => v_after.id,
    p_changes => v_changes);
  perform private.after_chore_change(v_actor, v_before, v_after);
end;
$$;

-- Soft-deletes a Chore: sets deleted_at, so it leaves the board, totals and
-- eligibility while requests and the Activity log keep pointing at it. The
-- log entry keeps the full Chore row.
create function public.delete_chore(p_actor uuid, p_chore uuid)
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
  update public.chores set deleted_at = now() where id = v_before.id returning * into v_after;

  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'chore_deleted',
    v_actor.display_name || ' deleted ' || v_before.name,
    p_chore => v_before.id,
    p_snapshot => to_jsonb(v_before));
  perform private.after_chore_change(v_actor, v_before, v_after);
end;
$$;

revoke execute on function public.edit_chore(uuid, date, uuid, text, date, integer, text, text) from public, anon;
grant execute on function public.edit_chore(uuid, date, uuid, text, date, integer, text, text) to authenticated;
revoke execute on function public.delete_chore(uuid, uuid) from public, anon;
grant execute on function public.delete_chore(uuid, uuid) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
