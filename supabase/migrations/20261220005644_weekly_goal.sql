-- Spec 5 (#29), S5-T9 (#50): weekly goal and celebrations.
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: weekly goal").
--
-- A Household opts in to one goal per Monday–Sunday week (its own calendar):
-- completed Effort over all non-deleted Effort due that week, Unassigned
-- chores included, so leaving work unassigned can't inflate progress.
-- Progress is computed when read, so edits, undo, deletion and restoration
-- recompute it, and Weekly totals stay exactly as they were.
--
-- - household_goals: one row per Household and week (explicit weekly opt-in;
--   the app offers the last goal as the default). The basic goal (100%, no
--   reward) is free; a custom target or an agreed non-monetary reward needs
--   Household Pro (private.household_has_pro), checked here. Without Pro a
--   stored custom goal counts as the basic goal (private.goal_target).
-- - celebrated_at: set at most once per Household goal and week, for the
--   current week only, when the goal is reached. Undo never clears it, so redo,
--   stopping and opting in again, or changing the target never celebrate twice.
-- - goal_celebrations_seen: each Member sees the celebration moment once, on
--   any device. celebration_preferences: a Member's own opt-out and reduced
--   motion (the app also honours the device's reduced-motion setting).
-- - Reset demo clears the Demo's goals (trigger on its demo_reset entry, so
--   reset_demo itself is untouched).

insert into public.activity_kinds (kind) values ('goal_set'), ('goal_stopped'), ('goal_reached')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.household_goals (
  -- Opaque key: Realtime sends a DELETE's old key to every subscriber.
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),
  target_percent smallint not null default 100 check (target_percent between 1 and 100),
  reward text check (char_length(reward) between 1 and 80 and reward = btrim(reward)),
  active boolean not null default true,
  set_by uuid not null,
  updated_at timestamptz not null default now(),
  celebrated_at timestamptz,
  constraint household_goals_one_per_week unique (household_id, week_start),
  constraint household_goals_set_by foreign key (household_id, set_by)
    references public.members (household_id, id) deferrable initially deferred
);

comment on table public.household_goals is
  'A Household''s opt-in goal for one Monday–Sunday week. Written only by set_weekly_goal, stop_weekly_goal and record_goal_reached.';

create table public.goal_celebrations_seen (
  goal_id uuid not null references public.household_goals (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid not null,
  seen_at timestamptz not null default now(),
  primary key (goal_id, member_id),
  constraint goal_celebrations_seen_member foreign key (household_id, member_id)
    references public.members (household_id, id) on delete cascade deferrable initially deferred
);

create table public.celebration_preferences (
  member_id uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  show_celebrations boolean not null default true,
  reduce_motion boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint celebration_preferences_member foreign key (household_id, member_id)
    references public.members (household_id, id) on delete cascade deferrable initially deferred
);

alter table public.household_goals enable row level security;
alter table public.goal_celebrations_seen enable row level security;
alter table public.celebration_preferences enable row level security;
revoke insert, update, delete, truncate on public.household_goals, public.goal_celebrations_seen,
  public.celebration_preferences from anon, authenticated;
grant select on public.household_goals, public.goal_celebrations_seen, public.celebration_preferences to authenticated;

create policy household_goals_select on public.household_goals
  for select to authenticated using (public.can_see_household(household_id));
create policy goal_celebrations_seen_select on public.goal_celebrations_seen
  for select to authenticated using (public.can_see_household(household_id));
create policy celebration_preferences_select on public.celebration_preferences
  for select to authenticated using (public.can_see_household(household_id));

-- Everyone sees a goal change or a celebration live. Seen marks and
-- preferences are personal and only reloaded.
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'household_goals'
  ) then
    alter publication supabase_realtime add table public.household_goals;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------

-- Completed and total Effort of the non-deleted Chores due in one week,
-- Unassigned included (mirrors lib/rules/goal.ts#goalProgress).
create function private.goal_progress(p_household uuid, p_week_start date, out done integer, out total integer)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(effort) filter (where c.done), 0)::integer,
         coalesce(sum(effort), 0)::integer
  from public.chores c
  where c.household_id = p_household
    and c.deleted_at is null
    and c.due_date between p_week_start and p_week_start + 6;
$$;

-- The target that counts: a custom one needs Pro (lib/rules/goal.ts#effectiveGoal).
create function private.goal_target(p_household uuid, p_target smallint)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case when private.household_has_pro(p_household) then p_target::integer else 100 end;
$$;

-- Records that a week's active goal was reached, once. True only for the call
-- that recorded it. Callers hold the Household lock.
create function private.try_celebrate(p_household uuid, p_week_start date)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_goal public.household_goals;
  v_done integer;
  v_total integer;
  v_target integer;
begin
  select * into v_goal from public.household_goals
  where household_id = p_household and week_start = p_week_start;
  if not found or not v_goal.active or v_goal.celebrated_at is not null then
    return false;
  end if;
  select p.done, p.total into v_done, v_total from private.goal_progress(p_household, p_week_start) p;
  v_target := private.goal_target(p_household, v_goal.target_percent);
  if v_total = 0 or v_done * 100 < v_target * v_total then
    return false;
  end if;
  update public.household_goals set celebrated_at = now() where id = v_goal.id;
  perform private.write_activity(
    p_household, null, 'goal_reached',
    format('The Household reached this week''s goal: %s%% of the planned effort done.', (v_done * 100) / v_total)
  );
  return true;
end;
$$;

-- A goal's reward: trimmed, blank = none, at most 80 characters, no currency
-- symbols (rewards are non-monetary). Raises invalid_reward.
create function private.clean_goal_reward(p_reward text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_reward text := nullif(btrim(p_reward), '');
begin
  if v_reward is not null and (char_length(v_reward) > 80 or v_reward ~ '[₹$€£¥]') then
    raise exception 'invalid_reward';
  end if;
  return v_reward;
end;
$$;

-- The acting Member for a goal write: act_as (lock), then household_archived.
create function private.act_as_goal_member(p_actor uuid)
returns public.members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members;
begin
  v_member := private.act_as(p_actor);
  if exists (select 1 from public.households where id = v_member.household_id and archived_at is not null) then
    raise exception 'household_archived';
  end if;
  return v_member;
end;
$$;

-- This week's or next week's Monday for the Household's today; invalid_week otherwise.
create function private.goal_week(p_household uuid, p_today date, p_week_start date)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_this date := private.week_start(private.chore_today(p_household, p_today));
begin
  if p_week_start is null or p_week_start not in (v_this, v_this + 7) then
    raise exception 'invalid_week';
  end if;
  return p_week_start;
end;
$$;

-- Reset demo starts the Demo's goals over (reset_demo writes demo_reset last).
create function private.clear_demo_goals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.household_goals where household_id = new.household_id;
  return new;
end;
$$;

create trigger activity_demo_reset_clears_goals
  after insert on public.activity
  for each row when (new.kind = 'demo_reset')
  execute function private.clear_demo_goals();

-- ---------------------------------------------------------------------------
-- Public calls
-- ---------------------------------------------------------------------------

-- Opts the Household in to a goal for this week or next week, or changes it.
-- Any current Member. A target other than 100 or a reward needs Household Pro.
-- Codes: not_allowed, household_archived, invalid_today, invalid_week,
-- invalid_goal_target, invalid_reward, pro_required. Returns the goal.
create function public.set_weekly_goal(
  p_actor uuid,
  p_today date,
  p_week_start date,
  p_target_percent integer,
  p_reward text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_week date;
  v_reward text;
  v_goal public.household_goals;
  v_this date;
begin
  v_actor := private.act_as_goal_member(p_actor);
  v_week := private.goal_week(v_actor.household_id, p_today, p_week_start);
  if p_target_percent is null or p_target_percent not between 1 and 100 then
    raise exception 'invalid_goal_target';
  end if;
  v_reward := private.clean_goal_reward(p_reward);
  if (p_target_percent <> 100 or v_reward is not null) and not private.household_has_pro(v_actor.household_id) then
    raise exception 'pro_required';
  end if;

  insert into public.household_goals as g (household_id, week_start, target_percent, reward, active, set_by)
  values (v_actor.household_id, v_week, p_target_percent, v_reward, true, v_actor.id)
  on conflict (household_id, week_start) do update
    set target_percent = excluded.target_percent,
        reward = excluded.reward,
        active = true,
        set_by = excluded.set_by,
        updated_at = now()
  returning * into v_goal;

  v_this := private.week_start(private.chore_today(v_actor.household_id, p_today));
  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'goal_set',
    format('%s set %s goal: %s%% of the planned effort%s.',
      v_actor.display_name,
      case when v_week = v_this then 'this week''s' else 'next week''s' end,
      v_goal.target_percent,
      case when v_goal.reward is null then '' else format(', reward: %s', v_goal.reward) end)
  );
  if v_week = v_this then
    perform private.try_celebrate(v_actor.household_id, v_week);
  end if;

  return jsonb_build_object(
    'id', v_goal.id,
    'week_start', v_goal.week_start,
    'target_percent', v_goal.target_percent,
    'reward', v_goal.reward,
    'active', v_goal.active
  );
end;
$$;

revoke execute on function public.set_weekly_goal(uuid, date, date, integer, text) from public, anon;
grant execute on function public.set_weekly_goal(uuid, date, date, integer, text) to authenticated;

-- Turns a week's goal off. Its celebration record stays, so opting in again
-- that week never celebrates twice. Codes: not_allowed, household_archived,
-- invalid_today, invalid_week, goal_not_found.
create function public.stop_weekly_goal(p_actor uuid, p_today date, p_week_start date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_week date;
  v_this date;
begin
  v_actor := private.act_as_goal_member(p_actor);
  v_week := private.goal_week(v_actor.household_id, p_today, p_week_start);
  update public.household_goals set active = false, set_by = v_actor.id, updated_at = now()
  where household_id = v_actor.household_id and week_start = v_week and active;
  if not found then
    raise exception 'goal_not_found';
  end if;
  v_this := private.week_start(private.chore_today(v_actor.household_id, p_today));
  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'goal_stopped',
    format('%s turned off %s goal.', v_actor.display_name,
      case when v_week = v_this then 'this week''s' else 'next week''s' end)
  );
end;
$$;

revoke execute on function public.stop_weekly_goal(uuid, date, date) from public, anon;
grant execute on function public.stop_weekly_goal(uuid, date, date) to authenticated;

-- Asks the database to record that this week's goal was reached. It checks
-- for itself, and records it at most once per Household goal and week, so
-- any Member's screen may ask, as often as it likes. Returns
-- {celebrated: true only for the call that recorded it, week_start}.
-- An archived Household records nothing. Codes: not_allowed, invalid_today.
create function public.record_goal_reached(p_actor uuid, p_today date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_week date;
begin
  v_actor := private.act_as(p_actor);
  v_week := private.week_start(private.chore_today(v_actor.household_id, p_today));
  if exists (select 1 from public.households where id = v_actor.household_id and archived_at is not null) then
    return jsonb_build_object('celebrated', false, 'week_start', v_week);
  end if;
  return jsonb_build_object('celebrated', private.try_celebrate(v_actor.household_id, v_week), 'week_start', v_week);
end;
$$;

revoke execute on function public.record_goal_reached(uuid, date) from public, anon;
grant execute on function public.record_goal_reached(uuid, date) to authenticated;

-- The acting Member has seen the week's celebration (idempotent; nothing to
-- mark without a celebrated goal). Codes: not_allowed.
create function public.mark_celebration_seen(p_actor uuid, p_week_start date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
begin
  v_actor := private.act_as(p_actor);
  insert into public.goal_celebrations_seen (goal_id, household_id, member_id)
  select g.id, g.household_id, v_actor.id
  from public.household_goals g
  where g.household_id = v_actor.household_id and g.week_start = p_week_start and g.celebrated_at is not null
  on conflict do nothing;
end;
$$;

revoke execute on function public.mark_celebration_seen(uuid, date) from public, anon;
grant execute on function public.mark_celebration_seen(uuid, date) to authenticated;

-- The acting Member's own celebration preferences. Allowed in an archived
-- Household (personal, changes nothing shared). Codes: not_allowed.
create function public.set_celebration_preferences(p_actor uuid, p_show_celebrations boolean, p_reduce_motion boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
begin
  v_actor := private.act_as(p_actor);
  insert into public.celebration_preferences (member_id, household_id, show_celebrations, reduce_motion)
  values (v_actor.id, v_actor.household_id, coalesce(p_show_celebrations, true), coalesce(p_reduce_motion, false))
  on conflict (member_id) do update
    set show_celebrations = excluded.show_celebrations,
        reduce_motion = excluded.reduce_motion,
        updated_at = now();
end;
$$;

revoke execute on function public.set_celebration_preferences(uuid, boolean, boolean) from public, anon;
grant execute on function public.set_celebration_preferences(uuid, boolean, boolean) to authenticated;

-- A week's goal progress as the database counts it:
-- {done, total, percent (rounded down), reached, target_percent (effective), active}.
-- Codes: not_allowed.
create function public.weekly_goal_progress(p_household uuid, p_week_start date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_goal public.household_goals;
  v_done integer;
  v_total integer;
  v_target integer;
begin
  if p_household is null or not public.can_see_household(p_household) then
    raise exception 'not_allowed';
  end if;
  select * into v_goal from public.household_goals where household_id = p_household and week_start = p_week_start;
  select p.done, p.total into v_done, v_total from private.goal_progress(p_household, p_week_start) p;
  v_target := private.goal_target(p_household, coalesce(v_goal.target_percent, 100::smallint));
  return jsonb_build_object(
    'done', v_done,
    'total', v_total,
    'percent', case when v_total = 0 then 0 else (v_done * 100) / v_total end,
    'reached', v_total > 0 and v_done * 100 >= v_target * v_total,
    'target_percent', v_target,
    'active', coalesce(v_goal.active, false)
  );
end;
$$;

revoke execute on function public.weekly_goal_progress(uuid, date) from public, anon;
grant execute on function public.weekly_goal_progress(uuid, date) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
