-- Spec 4 (#28), S4-T11 (#39): Demo practice (story 31).
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions: Demo practice").
--
-- * The Demo household's sample data gains Spec 4 practice material, laid in
--   the same deterministic Demo calendar (private.demo_week_start):
--   - a weekly Schedule, "Take out recycling" every Monday, with everyone in
--     its Rotation in join order (you → Dev → Priya → Sam). It has been
--     running for two weeks, so the sample Take out recycling (Priya's, Monday
--     of the Demo week) is its occurrence and Sam's turn is next. Any of its
--     occurrences already due in This week and Next week are generated
--     straight away, so the board never has to;
--   - a pending Cover request: Dev asked Priya to cover Wipe counters (it
--     leaves your requests, and the Guided tour's swap, untouched);
--   - Shared expenses in INR (₹2,400 groceries Priya paid, ₹1,000 internet
--     you paid, ₹350 cleaning supplies Sam paid for you, Dev and Sam: the
--     equal split shows its remainder), Dev's confirmed ₹600 repayment to
--     Priya and Sam's pending ₹133.33 repayment for you to confirm or reject.
--   Every item goes through the same helpers and wording as the real
--   database actions, and its Activity log entry is timestamped a few
--   minutes back, oldest first, before the existing swap history.
-- * reset_demo clears everything practised (Schedules and their Rotations,
--   unavailability, Cover and Swap requests, expenses with their Shares,
--   revisions, proposals and Disputes, repayments, notifications, the
--   currency) and seeds the fixtures again, so a reset Demo matches a new one.
--   Members, and with them the Guided tour's cast, are kept.
-- Decided with Codex (gpt-6.3-astra): reset re-seeds the finance fixtures
-- after wiping all Demo finance, rather than leaving finance empty.

-- Moves the Activity log entries p_household gained after p_after to p_at:
-- fixtures are written now but belong a few minutes back.
create function private.demo_backdate(p_household uuid, p_after bigint, p_at timestamptz)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last bigint;
begin
  update public.activity set created_at = p_at
  where household_id = p_household and id > p_after;
  select coalesce(max(id), p_after) into v_last from public.activity where household_id = p_household;
  return v_last;
end;
$$;

-- The newest Activity log id in p_household (0 if none).
create function private.demo_last_activity(p_household uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(max(id), 0) from public.activity where household_id = p_household;
$$;

-- An equal-split sample expense, recorded as its Payer would record it.
create function private.seed_demo_expense(
  p_household uuid,
  p_payer uuid,
  p_total bigint,
  p_category text,
  p_description text,
  p_spent_on date,
  p_participants uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payer public.members;
  v_currency text;
begin
  select * into v_payer from public.members where id = p_payer;
  select currency into v_currency from public.households where id = p_household;
  return private.apply_expense(
    p_household, null, v_payer, v_currency,
    jsonb_build_object(
      'total', p_total, 'category', p_category, 'description', p_description,
      'spent_on', p_spent_on, 'split', 'equal',
      'shares', private.build_shares(p_household, p_total, 'equal', p_participants, null)),
    null);
end;
$$;

-- Loads the sample Chores, Schedule, requests, expenses, repayments and
-- their history into an empty Demo household. The history is timestamped a
-- few minutes before now. The four Demo members must already exist.
create or replace function private.seed_demo(p_household uuid, p_today date, p_owner uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_monday date := private.demo_week_start(p_today);
  v_you public.members;
  v_dev uuid;
  v_priya uuid;
  v_sam uuid;
  v_mop public.chores;
  v_windows public.chores;
  v_bins public.chores;
  v_balcony public.chores;
  v_oven public.chores;
  v_towels public.chores;
  v_counters public.chores;
  v_accepted uuid;
  v_declined uuid;
  v_pending uuid;
  v_priyas uuid;
  v_cover uuid;
  v_schedule uuid;
  v_currency text;
  v_spent date;
  v_repaid uuid;
  v_owed uuid;
  v_last bigint;
begin
  select * into v_you from public.members where household_id = p_household and demo_slot = 'you';
  select id into v_dev from public.members where household_id = p_household and demo_slot = 'dev';
  select id into v_priya from public.members where household_id = p_household and demo_slot = 'priya';
  select id into v_sam from public.members where household_id = p_household and demo_slot = 'sam';
  if v_you.id is null or v_dev is null or v_priya is null or v_sam is null then
    raise exception 'demo_members_missing';
  end if;

  -- Chores, as they stand after the request history (weekday offsets from Monday).
  insert into public.chores (household_id, name, room, notes, due_date, effort, assignee_id, done)
  select p_household, s.name, s.room, s.notes, v_monday + s.day, s.effort, s.assignee, s.done
  from (values
    ('Clean bathroom',     'Bathroom',    'incl. shower screen', 5, 3, v_you.id, false),
    ('Take out bins',      'Outdoors',    null,                  4, 1, v_you.id, false),
    ('Water plants',       'Living room', null,                  1, 1, v_you.id, true),
    ('Grocery run',        'Other',       null,                  0, 2, v_you.id, true),
    ('Vacuum',             'Living room', null,                  3, 2, v_dev,    false),
    ('Wipe counters',      'Kitchen',     null,                  4, 1, v_dev,    false),
    ('Wash dishes',        'Kitchen',     null,                  1, 2, v_dev,    true),
    ('Wash towels',        'Bathroom',    null,                  6, 2, v_dev,    false),
    ('Mop kitchen',        'Kitchen',     null,                  4, 3, v_priya,  false),
    ('Take out recycling', 'Outdoors',    null,                  0, 1, v_priya,  true),
    ('Dust living room',   'Living room', null,                  2, 1, v_priya,  false),
    ('Clean oven',         'Kitchen',     null,                  5, 3, v_sam,    false),
    ('Clean windows',      'Living room', null,                  3, 2, v_sam,    false),
    ('Sweep balcony',      'Outdoors',    null,                  0, 1, v_sam,    false),
    ('Clean fridge',       'Kitchen',     null,                  6, 2, null,     false),
    ('Descale kettle',     'Kitchen',     null,                  3, 1, null,     false)
  ) as s (name, room, notes, day, effort, assignee, done);

  select * into v_mop from public.chores where household_id = p_household and name = 'Mop kitchen';
  select * into v_windows from public.chores where household_id = p_household and name = 'Clean windows';
  select * into v_bins from public.chores where household_id = p_household and name = 'Take out bins';
  select * into v_balcony from public.chores where household_id = p_household and name = 'Sweep balcony';
  select * into v_oven from public.chores where household_id = p_household and name = 'Clean oven';
  select * into v_towels from public.chores where household_id = p_household and name = 'Wash towels';
  select * into v_counters from public.chores where household_id = p_household and name = 'Wipe counters';

  -- The weekly Schedule: everyone, in join order, from two Mondays before the
  -- Demo week (your turn, then Dev's); the Demo week's Monday was Priya's.
  insert into public.schedules (
    household_id, name, room, effort, starts_on, generate_from, is_general, next_position, created_by
  ) values (
    p_household, 'Take out recycling', 'Outdoors', 1, v_monday - 14, v_monday, true, 4, v_priya
  ) returning id into v_schedule;
  insert into public.schedule_rotations (household_id, schedule_id, member_id, position)
  values (p_household, v_schedule, v_you.id, 1), (p_household, v_schedule, v_dev, 2),
         (p_household, v_schedule, v_priya, 3), (p_household, v_schedule, v_sam, 4);
  update public.chores set schedule_id = v_schedule, occurrence_on = v_monday
  where household_id = p_household and name = 'Take out recycling';

  v_last := private.demo_last_activity(p_household);
  perform private.write_activity(p_household, v_priya, 'schedule_created',
    'Priya set up a weekly Schedule: Take out recycling every Monday from '
      || private.date_label(v_monday - 14) || ', taking turns '
      || v_you.display_name || ' → Dev → Priya → Sam',
    p_changes => jsonb_build_object('schedule_id', v_schedule),
    p_created_at => now() - interval '40 minutes', p_actor_account => p_owner);
  v_last := private.demo_last_activity(p_household);

  -- Shared expenses, dated no earlier than the Demo members joined (so none
  -- of them counts as a later joiner when you practise editing).
  select currency into v_currency from public.households where id = p_household;
  v_spent := least(p_today, greatest(p_today - 2, (v_you.created_at)::date));
  perform private.seed_demo_expense(p_household, v_priya, 240000, 'groceries', 'Groceries for the week',
    v_spent, array[v_you.id, v_dev, v_priya, v_sam]);
  v_last := private.demo_backdate(p_household, v_last, now() - interval '38 minutes');
  perform private.seed_demo_expense(p_household, v_you.id, 100000, 'utilities', 'Internet bill',
    least(v_spent + 1, p_today), array[v_you.id, v_dev, v_priya, v_sam]);
  v_last := private.demo_backdate(p_household, v_last, now() - interval '36 minutes');
  perform private.seed_demo_expense(p_household, v_sam, 35000, 'household', 'Cleaning supplies',
    p_today, array[v_you.id, v_dev, v_sam]);
  v_last := private.demo_backdate(p_household, v_last, now() - interval '34 minutes');

  -- Repayments: Dev paid Priya back for the groceries and Priya confirmed it
  -- (a Settlement); Sam says they paid you what they owe you, waiting for you.
  insert into public.settlements (household_id, payer_id, recipient_id, currency, amount_minor, status, resolved_at)
  values (p_household, v_dev, v_priya, v_currency, 60000, 'confirmed', now())
  returning id into v_repaid;
  perform private.write_activity(p_household, v_dev, 'repayment_recorded',
    'Dev says they repaid Priya ' || private.money_label(v_currency, 60000) || '. Waiting for Priya to confirm',
    p_snapshot => jsonb_build_object('repayment_id', v_repaid, 'amount', 60000, 'currency', v_currency),
    p_created_at => now() - interval '30 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_priya, 'repayment_confirmed',
    'Priya confirmed receiving Dev''s repayment of ' || private.money_label(v_currency, 60000) || ' to Priya',
    p_snapshot => jsonb_build_object('repayment_id', v_repaid),
    p_created_at => now() - interval '28 minutes', p_actor_account => p_owner);

  insert into public.settlements (household_id, payer_id, recipient_id, currency, amount_minor, note)
  values (p_household, v_sam, v_you.id, v_currency, 13333, 'UPI')
  returning id into v_owed;
  perform private.write_activity(p_household, v_sam, 'repayment_recorded',
    'Sam says they repaid ' || v_you.display_name || ' ' || private.money_label(v_currency, 13333)
      || ' (UPI). Waiting for ' || v_you.display_name || ' to confirm',
    p_snapshot => jsonb_build_object('repayment_id', v_owed, 'amount', 13333, 'currency', v_currency),
    p_created_at => now() - interval '20 minutes', p_actor_account => p_owner);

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

  -- Declined: you asked Sam to swap Take out bins for Sweep balcony.
  insert into public.swap_requests (
    household_id, sender_id, recipient_id, offered_chore_id, requested_chore_id,
    offered_snapshot, requested_snapshot, status, created_at, resolved_at, resolved_by
  ) values (
    p_household, v_you.id, v_sam, v_bins.id, v_balcony.id,
    private.chore_snapshot(v_bins), private.chore_snapshot(v_balcony),
    'declined',
    now() - interval '10 minutes', now() - interval '6 minutes', v_sam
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

  -- Pending: Priya asked you to swap Mop kitchen for Take out bins.
  -- If you accept, you 7 -> 9 and Priya 5 -> 3.
  insert into public.swap_requests (
    household_id, sender_id, recipient_id, offered_chore_id, requested_chore_id,
    offered_snapshot, requested_snapshot, status, created_at
  ) values (
    p_household, v_priya, v_you.id, v_mop.id, v_bins.id,
    private.chore_snapshot(v_mop), private.chore_snapshot(v_bins),
    'pending',
    now() - interval '2 minutes'
  ) returning id into v_priyas;

  -- Pending Cover request: Dev asked Priya to cover Wipe counters.
  insert into public.swap_requests (
    household_id, kind, sender_id, recipient_id, offered_chore_id, offered_snapshot, status, created_at
  ) values (
    p_household, 'cover', v_dev, v_priya, v_counters.id, private.chore_snapshot(v_counters),
    'pending', now() - interval '1 minute'
  ) returning id into v_cover;

  -- Matching Activity log entries, oldest first so the ids follow the times.
  perform private.write_activity(p_household, v_sam, 'swap_requested',
    'Sam asked Priya to swap Mop kitchen for Clean windows',
    p_chore => v_mop.id, p_request => v_accepted,
    p_created_at => now() - interval '12 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_you.id, 'swap_requested',
    v_you.display_name || ' asked Sam to swap Take out bins for Sweep balcony',
    p_chore => v_bins.id, p_request => v_declined,
    p_created_at => now() - interval '10 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_priya, 'swap_accepted',
    'Priya accepted Sam''s swap: Mop kitchen for Clean windows',
    p_chore => v_mop.id, p_request => v_accepted,
    p_changes => jsonb_build_object(
      'Mop kitchen', jsonb_build_object('assignee_id', jsonb_build_object('old', v_sam, 'new', v_priya)),
      'Clean windows', jsonb_build_object('assignee_id', jsonb_build_object('old', v_priya, 'new', v_sam))),
    p_created_at => now() - interval '8 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_sam, 'swap_declined',
    'Sam declined ' || v_you.display_name || '''s swap: Take out bins for Sweep balcony',
    p_chore => v_bins.id, p_request => v_declined,
    p_created_at => now() - interval '6 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_sam, 'swap_requested',
    'Sam asked Dev to swap Clean oven for Wash towels',
    p_chore => v_oven.id, p_request => v_pending,
    p_created_at => now() - interval '4 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_priya, 'swap_requested',
    'Priya asked ' || v_you.display_name || ' to swap Mop kitchen for Take out bins',
    p_chore => v_mop.id, p_request => v_priyas,
    p_created_at => now() - interval '2 minutes', p_actor_account => p_owner);
  perform private.write_activity(p_household, v_dev, 'cover_requested',
    'Dev asked Priya to cover Wipe counters',
    p_chore => v_counters.id, p_request => v_cover,
    p_created_at => now() - interval '1 minute', p_actor_account => p_owner);

  -- The Schedule's occurrences already due (Next week's Monday, when the Demo
  -- week is This week), so a fresh or reset Demo is complete at once.
  v_last := private.demo_last_activity(p_household);
  perform private.generate_schedules(p_household, p_today);
  perform private.demo_backdate(p_household, v_last, now() - interval '30 seconds');
end;
$$;

-- Owner only. Clears everything practised in the Demo household and seeds the
-- sample data again; the Demo members stay.
create or replace function public.reset_demo(p_household uuid, p_today date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household public.households;
begin
  perform private.check_today(p_today);
  if not exists (
    select 1 from public.households
    where id = p_household and is_demo and owner = (select auth.uid())
  ) then
    raise exception 'not_allowed';
  end if;
  v_household := private.lock_household(p_household);
  if not v_household.is_demo or v_household.owner is distinct from auth.uid() then
    raise exception 'not_allowed';
  end if;

  delete from public.notifications where household_id = p_household;
  delete from public.activity where household_id = p_household;
  delete from public.swap_requests where household_id = p_household;
  -- Finance: Disputes, Shares, revisions, proposals and consents go with
  -- their expenses; repayments separately.
  delete from public.disputes where household_id = p_household;
  delete from public.settlements where household_id = p_household;
  delete from public.expense_proposals where household_id = p_household;
  delete from public.expenses where household_id = p_household;
  delete from public.chores where household_id = p_household;
  -- Rotations go with their Schedules.
  delete from public.schedules where household_id = p_household;
  delete from public.unavailability where household_id = p_household;
  -- The currency unlocks with the expenses gone: back to the default.
  update public.households set currency = 'INR' where id = p_household and currency <> 'INR';

  perform private.seed_demo(p_household, p_today, v_household.owner);
  perform private.write_activity(p_household, null, 'demo_reset', 'Demo reset',
    p_actor_account => v_household.owner);
end;
$$;

revoke execute on function public.reset_demo(uuid, date) from public, anon;
grant execute on function public.reset_demo(uuid, date) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
