-- Spec 4 (#28), S4-T5 (#33): Household time zone and calendar.
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions: Household time zone").
--
-- A real Household's "today", This week and Next week follow its shared time
-- zone, households.time_zone (an IANA name; null = not chosen yet, and the
-- calendar falls back to UTC). Monday–Sunday weeks as before. A new Household
-- starts with its creator's browser zone; an existing one chooses its first
-- zone directly; later changes go through the time-zone vote (S4-T3, #31).
-- Demo households keep the browser's date (check_today), so the sample week
-- stays deterministic. Existing due dates are plain dates and are untouched.

-- #31 may add the same column; either order works.
alter table public.households add column if not exists time_zone text;
comment on column public.households.time_zone is
  'The shared IANA time zone of a real Household''s calendar. Null until chosen: UTC is used meanwhile.';

insert into public.activity_kinds (kind) values ('time_zone_set') on conflict do nothing;

-- Whether p_zone is a time zone name Postgres knows.
create or replace function private.valid_time_zone(p_zone text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_zone is not null
     and exists (select 1 from pg_catalog.pg_timezone_names where name = p_zone);
$$;

-- The Household's date at p_at in its time zone (UTC while it has none).
create or replace function private.household_today(p_household uuid, p_at timestamptz default now())
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select (p_at at time zone coalesce(h.time_zone, 'UTC'))::date
  from public.households h
  where h.id = p_household;
$$;

-- The "today" a Chore write uses. Real Household: the server's date in the
-- Household's zone, with the browser's p_today accepted only within one day of
-- it (invalid_today). Demo household: the browser's date, as before.
create or replace function private.chore_today(p_household uuid, p_today date)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date;
begin
  if (select is_demo from public.households where id = p_household) then
    perform private.check_today(p_today);
    return p_today;
  end if;
  v_today := private.household_today(p_household);
  if p_today is null or abs(p_today - v_today) > 1 then
    raise exception 'invalid_today';
  end if;
  return v_today;
end;
$$;

-- The Household's date at p_at (default now) in its time zone: the "today"
-- its board and due-date checks use. Raises not_allowed for a Household the
-- caller can't see.
create or replace function public.household_today(p_household uuid, p_at timestamptz default now())
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.can_see_household(p_household) then
    raise exception 'not_allowed';
  end if;
  return private.household_today(p_household, coalesce(p_at, now()));
end;
$$;

revoke execute on function public.household_today(uuid, timestamptz) from public, anon;
grant execute on function public.household_today(uuid, timestamptz) to authenticated;

-- create_household with the creator's time zone. The one-argument version
-- stays as it is (no zone); a zone Postgres doesn't know is dropped rather
-- than failing the creation, and the Household then prompts for one.
create or replace function public.create_household(p_name text, p_time_zone text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household uuid := public.create_household(p_name);
begin
  if private.valid_time_zone(p_time_zone) then
    update public.households set time_zone = p_time_zone where id = v_household;
  end if;
  return v_household;
end;
$$;

revoke execute on function public.create_household(text, text) from public, anon;
grant execute on function public.create_household(text, text) to authenticated;

-- First selection of a real Household's time zone, by any current Member,
-- only while it has none (time_zone_already_set otherwise: later changes are
-- voted on). Codes: invalid_time_zone, time_zone_already_set, not_allowed.
create or replace function public.set_household_time_zone(p_actor uuid, p_time_zone text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as_real_member(p_actor);
  v_zone text := btrim(p_time_zone);
begin
  if not private.valid_time_zone(v_zone) then
    raise exception 'invalid_time_zone';
  end if;
  if (select time_zone from public.households where id = v_actor.household_id) is not null then
    raise exception 'time_zone_already_set';
  end if;

  update public.households set time_zone = v_zone where id = v_actor.household_id;
  perform private.write_activity(v_actor.household_id, v_actor.id, 'time_zone_set',
    v_actor.display_name || ' set the Household''s time zone to ' || v_zone,
    p_changes => jsonb_build_object('time_zone', jsonb_build_object('old', null, 'new', v_zone)));
end;
$$;

revoke execute on function public.set_household_time_zone(uuid, text) from public, anon;
grant execute on function public.set_household_time_zone(uuid, text) to authenticated;

-- add_chore and edit_chore as before, with "today" from private.chore_today.
create or replace function public.add_chore(
  p_actor uuid,
  p_today date,
  p_name text,
  p_due_date date,
  p_effort integer,
  p_room text default null,
  p_notes text default null,
  p_assignee uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_today date;
  v_fields public.chores;
  v_assignee public.members;
  v_chore public.chores;
begin
  v_today := private.chore_today(v_actor.household_id, p_today);
  v_fields := private.clean_chore_fields(v_today, p_name, p_due_date, p_effort, p_room, p_notes, true);
  if p_assignee is not null then
    v_assignee := private.household_member(v_actor.household_id, p_assignee);
  end if;

  insert into public.chores (household_id, name, room, notes, due_date, effort, assignee_id)
  values (v_actor.household_id, v_fields.name, v_fields.room, v_fields.notes,
          v_fields.due_date, v_fields.effort, v_assignee.id)
  returning * into v_chore;

  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'chore_added',
    v_actor.display_name || ' added ' || v_chore.name
      || coalesce(' for ' || v_assignee.display_name, ''),
    p_chore => v_chore.id,
    p_snapshot => to_jsonb(v_chore));
  return v_chore.id;
end;
$$;

create or replace function public.edit_chore(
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
  v_today date;
  v_before public.chores;
  v_fields public.chores;
  v_after public.chores;
  v_changes jsonb := '{}';
  v_parts text[] := '{}';
begin
  v_today := private.chore_today(v_actor.household_id, p_today);
  v_before := private.household_chore(v_actor.household_id, p_chore);
  v_fields := private.clean_chore_fields(v_today, p_name, p_due_date, p_effort, p_room, p_notes,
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

revoke execute on function public.add_chore(uuid, date, text, date, integer, text, text, uuid) from public, anon;
grant execute on function public.add_chore(uuid, date, text, date, integer, text, text, uuid) to authenticated;
revoke execute on function public.edit_chore(uuid, date, uuid, text, date, integer, text, text) from public, anon;
grant execute on function public.edit_chore(uuid, date, uuid, text, date, integer, text, text) to authenticated;

-- Members see a zone set or changed live (the frame re-renders).
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'households'
  ) then
    alter publication supabase_realtime add table public.households;
  end if;
end;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
