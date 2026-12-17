-- Spec 1 Chore functions, part 1: input checks and add_chore.
-- Design: docs/specs/01-database-design.md (§2 dates, §3 error codes, §8
-- limits). The limits mirror lib/rules/schemas.ts (INPUT_LIMITS, ROOMS).

-- Checks and tidies the editable fields of a Chore. Name is trimmed and must
-- be 1–60 characters; blank Room or notes become empty; notes are trimmed and
-- at most 200 characters; Effort is 1–3. When p_check_due is set, the due date
-- must fall in This week or Next week relative to p_today (Monday of this
-- week to Sunday of next week). Returns a chores row carrying only the tidied
-- fields; raises a fixed error code otherwise.
create function private.clean_chore_fields(
  p_today date,
  p_name text,
  p_due_date date,
  p_effort integer,
  p_room text,
  p_notes text,
  p_check_due boolean
)
returns public.chores
language plpgsql
stable
set search_path = ''
as $$
declare
  v_chore public.chores;
begin
  v_chore.name := btrim(coalesce(p_name, ''));
  if char_length(v_chore.name) not between 1 and 60 then
    raise exception 'invalid_name';
  end if;

  if p_due_date is null then
    raise exception 'due_outside_range';
  end if;
  if p_check_due and p_due_date not between private.week_start(p_today)
                                         and private.week_start(p_today) + 13 then
    raise exception 'due_outside_range';
  end if;
  v_chore.due_date := p_due_date;

  if p_effort is null or p_effort not between 1 and 3 then
    raise exception 'invalid_effort';
  end if;
  v_chore.effort := p_effort;

  v_chore.room := nullif(btrim(coalesce(p_room, '')), '');
  if v_chore.room is not null
     and v_chore.room not in ('Kitchen', 'Bathroom', 'Living room', 'Bedroom', 'Outdoors', 'Other') then
    raise exception 'invalid_room';
  end if;

  v_chore.notes := nullif(btrim(coalesce(p_notes, '')), '');
  if char_length(v_chore.notes) > 200 then
    raise exception 'invalid_notes';
  end if;

  return v_chore;
end;
$$;

-- The Member, if p_member is one of p_household's; raises invalid_assignee otherwise.
create function private.household_member(p_household uuid, p_member uuid)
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
  where id = p_member and household_id = p_household;
  if not found then
    raise exception 'invalid_assignee';
  end if;
  return v_member;
end;
$$;

-- Adds a Chore to the acting Member's Household, Unassigned unless
-- p_assignee names a Member of that Household. Returns the new Chore's id.
create function public.add_chore(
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
  v_fields public.chores;
  v_assignee public.members;
  v_chore public.chores;
begin
  perform private.check_today(p_today);
  v_fields := private.clean_chore_fields(p_today, p_name, p_due_date, p_effort, p_room, p_notes, true);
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

revoke execute on function public.add_chore(uuid, date, text, date, integer, text, text, uuid) from public, anon;
grant execute on function public.add_chore(uuid, date, text, date, integer, text, text, uuid) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
