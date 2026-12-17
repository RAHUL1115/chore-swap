-- Spec 1 Demo household: create_my_demo, reset_demo and the sample data.
-- Design: docs/specs/01-database-design.md; data: docs/specs/01-core-and-demo.md
-- ("Demo week", "Sample data", "Request history").

-- The Monday of the demo week: this week if today is Monday to Thursday,
-- next week Friday to Sunday. Mirrors lib/rules/demo.ts.
create function private.demo_week_start(p_today date)
returns date
language sql
immutable
set search_path = ''
as $$
  select private.week_start(p_today)
       + case when extract(isodow from p_today) <= 4 then 0 else 7 end;
$$;

-- Loads the sample Chores and request history into an empty Demo household.
-- The history's requests and Activity log entries are timestamped a few
-- minutes before now. The four Demo members must already exist.
create function private.seed_demo(p_household uuid, p_today date, p_owner uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_monday date := private.demo_week_start(p_today);
  v_maya uuid;
  v_dev uuid;
  v_priya uuid;
  v_sam uuid;
  v_mop public.chores;
  v_windows public.chores;
  v_bins public.chores;
  v_dust public.chores;
  v_oven public.chores;
  v_towels public.chores;
  v_accepted uuid;
  v_declined uuid;
  v_pending uuid;
begin
  select id into v_maya from public.members where household_id = p_household and display_name = 'Maya';
  select id into v_dev from public.members where household_id = p_household and display_name = 'Dev';
  select id into v_priya from public.members where household_id = p_household and display_name = 'Priya';
  select id into v_sam from public.members where household_id = p_household and display_name = 'Sam';
  if v_maya is null or v_dev is null or v_priya is null or v_sam is null then
    raise exception 'demo_members_missing';
  end if;

  -- Chores, as they stand after the request history (weekday offsets from Monday).
  insert into public.chores (household_id, name, room, notes, due_date, effort, assignee_id, done)
  select p_household, s.name, s.room, s.notes, v_monday + s.day, s.effort, s.assignee, s.done
  from (values
    ('Clean bathroom',     'Bathroom',    'incl. shower screen', 5, 3, v_maya,  false),
    ('Take out bins',      'Outdoors',    null,                  4, 1, v_maya,  false),
    ('Water plants',       'Living room', null,                  1, 1, v_maya,  true),
    ('Grocery run',        'Other',       null,                  0, 2, v_maya,  true),
    ('Vacuum',             'Living room', null,                  3, 2, v_dev,   false),
    ('Wipe counters',      'Kitchen',     null,                  4, 1, v_dev,   false),
    ('Wash dishes',        'Kitchen',     null,                  1, 2, v_dev,   true),
    ('Wash towels',        'Bathroom',    null,                  6, 2, v_dev,   false),
    ('Mop kitchen',        'Kitchen',     null,                  4, 3, v_priya, false),
    ('Take out recycling', 'Outdoors',    null,                  0, 1, v_priya, true),
    ('Dust living room',   'Living room', null,                  2, 1, v_priya, false),
    ('Clean oven',         'Kitchen',     null,                  5, 3, v_sam,   false),
    ('Clean windows',      'Living room', null,                  3, 2, v_sam,   false),
    ('Sweep balcony',      'Outdoors',    null,                  0, 1, v_sam,   false),
    ('Clean fridge',       'Kitchen',     null,                  6, 2, null,    false),
    ('Descale kettle',     'Kitchen',     null,                  3, 1, null,    false)
  ) as s (name, room, notes, day, effort, assignee, done);

  select * into v_mop from public.chores where household_id = p_household and name = 'Mop kitchen';
  select * into v_windows from public.chores where household_id = p_household and name = 'Clean windows';
  select * into v_bins from public.chores where household_id = p_household and name = 'Take out bins';
  select * into v_dust from public.chores where household_id = p_household and name = 'Dust living room';
  select * into v_oven from public.chores where household_id = p_household and name = 'Clean oven';
  select * into v_towels from public.chores where household_id = p_household and name = 'Wash towels';

  -- Accepted: Sam asked Priya to swap Mop kitchen for Clean windows.
  -- Snapshots are as sent (before the swap). Sam 7 -> 6, Priya 4 -> 5.
  insert into public.swap_requests (
    household_id, sender_id, recipient_id, offered_chore_id, requested_chore_id,
    offered_snapshot, requested_snapshot, status, totals, created_at, resolved_at, resolved_by
  ) values (
    p_household, v_sam, v_priya, v_mop.id, v_windows.id,
    private.chore_snapshot(v_mop) || jsonb_build_object('assignee_id', v_sam),
    private.chore_snapshot(v_windows) || jsonb_build_object('assignee_id', v_priya),
    'accepted',
    '{"sender": {"before": 7, "after": 6}, "recipient": {"before": 4, "after": 5}}',
    now() - interval '12 minutes', now() - interval '8 minutes', v_priya
  ) returning id into v_accepted;

  -- Declined: Maya asked Priya to swap Take out bins for Dust living room.
  insert into public.swap_requests (
    household_id, sender_id, recipient_id, offered_chore_id, requested_chore_id,
    offered_snapshot, requested_snapshot, status, created_at, resolved_at, resolved_by
  ) values (
    p_household, v_maya, v_priya, v_bins.id, v_dust.id,
    private.chore_snapshot(v_bins), private.chore_snapshot(v_dust),
    'declined',
    now() - interval '10 minutes', now() - interval '6 minutes', v_priya
  ) returning id into v_declined;

  -- Pending: Sam asked Dev to swap Clean oven for Wash towels.
  insert into public.swap_requests (
    household_id, sender_id, recipient_id, offered_chore_id, requested_chore_id,
    offered_snapshot, requested_snapshot, status, created_at
  ) values (
    p_household, v_sam, v_dev, v_oven.id, v_towels.id,
    private.chore_snapshot(v_oven), private.chore_snapshot(v_towels),
    'pending',
    now() - interval '4 minutes'
  ) returning id into v_pending;

  -- Matching Activity log entries, oldest first so the ids follow the times.
  perform private.write_activity(p_household, v_sam, 'swap_requested',
    'Sam asked Priya to swap Mop kitchen for Clean windows',
    p_chore => v_mop.id, p_request => v_accepted,
    p_created_at => now() - interval '12 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_maya, 'swap_requested',
    'Maya asked Priya to swap Take out bins for Dust living room',
    p_chore => v_bins.id, p_request => v_declined,
    p_created_at => now() - interval '10 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_priya, 'swap_accepted',
    'Priya accepted Sam''s swap: Mop kitchen for Clean windows',
    p_chore => v_mop.id, p_request => v_accepted,
    p_changes => jsonb_build_object(
      'Mop kitchen', jsonb_build_object('assignee_id', jsonb_build_object('old', v_sam, 'new', v_priya)),
      'Clean windows', jsonb_build_object('assignee_id', jsonb_build_object('old', v_priya, 'new', v_sam))),
    p_created_at => now() - interval '8 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_priya, 'swap_declined',
    'Priya declined Maya''s swap: Take out bins for Dust living room',
    p_chore => v_bins.id, p_request => v_declined,
    p_created_at => now() - interval '6 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_sam, 'swap_requested',
    'Sam asked Dev to swap Clean oven for Wash towels',
    p_chore => v_oven.id, p_request => v_pending,
    p_created_at => now() - interval '4 minutes', p_actor_account => p_owner);
end;
$$;

-- Creates the caller's Demo household with Maya, Dev, Priya and Sam (no
-- Accounts) and the sample data. One per Account: a repeat call returns the
-- existing one. Returns the Household id.
create function public.create_my_demo(p_today date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_household uuid;
begin
  if v_owner is null then
    raise exception 'not_allowed';
  end if;
  perform private.check_today(p_today);

  insert into public.households (name, is_demo, owner)
  values ('Demo household', true, v_owner)
  on conflict (owner) where is_demo do nothing
  returning id into v_household;

  if v_household is null then
    select id into v_household from public.households where owner = v_owner and is_demo;
    return v_household;
  end if;

  insert into public.members (household_id, display_name, colour)
  values (v_household, 'Maya', 'm1'), (v_household, 'Dev', 'm2'),
         (v_household, 'Priya', 'm3'), (v_household, 'Sam', 'm4');

  perform private.seed_demo(v_household, p_today, v_owner);
  return v_household;
end;
$$;

-- Owner only. Deletes the Demo household's Chores, requests and Activity log,
-- loads the sample data again (Demo members stay), and logs "Demo reset" by
-- the owner's Account.
create function public.reset_demo(p_household uuid, p_today date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household public.households;
begin
  perform private.check_today(p_today);
  v_household := private.lock_household(p_household);
  if not v_household.is_demo or v_household.owner is distinct from auth.uid() then
    raise exception 'not_allowed';
  end if;

  delete from public.activity where household_id = p_household;
  delete from public.swap_requests where household_id = p_household;
  delete from public.chores where household_id = p_household;

  perform private.seed_demo(p_household, p_today, v_household.owner);
  perform private.write_activity(p_household, null, 'demo_reset', 'Demo reset',
    p_actor_account => v_household.owner);
end;
$$;

revoke execute on function public.create_my_demo(date) from public, anon;
grant execute on function public.create_my_demo(date) to authenticated;
revoke execute on function public.reset_demo(uuid, date) from public, anon;
grant execute on function public.reset_demo(uuid, date) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
