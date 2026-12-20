-- Spec 5 (#29), S5-T11 (#52): Demo practice for Spec 5 (story 25).
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: Demo practice").
--
-- * The Demo household already explores every Pro feature
--   (private.household_has_pro is true for it) and never holds an
--   entitlement, an order or a payment attempt. Its owner now practises
--   checkout entirely in the database: start_demo_checkout confirms the split
--   (same rules as confirm_pro_purchase) and leaves a pending practice that
--   survives closing the browser; finish_demo_checkout ends it as a success,
--   a cancellation or a failure. Success records one ordinary Shared expense,
--   "Household Pro upgrade (practice)", paid by the purchaser, in the Demo
--   only. No gateway, no pro_orders, no household_entitlements. After a
--   success, practice waits for a reset (like a Household that has Pro).
-- * Sample data for Spec 5, in the same deterministic Demo calendar:
--   - the Demo members' memberships start a week before the month two months
--     back, so older sample expenses never ask for later-joiner consent;
--   - four older expenses of ₹1,200 (two months back and last month), one paid
--     by each Demo member and split equally, so they net to zero pair by pair
--     (Spec 4 balances unchanged) while spending reports get three months;
--   - a custom Schedule: Change bed sheets every 2 weeks on Tue and Fri, a
--     Rotation group of you then Priya, starting the Tuesday two weeks after
--     the Demo week (so the Demo week's board and Weekly totals don't change;
--     the Schedules screen previews it);
--   - the Demo week's goal: 80% with the reward "Choose movie night", set by
--     Priya (6 of 28 Effort done, so not reached);
--   - badges: Priya's seen recurring_done badge for the sample Take out
--     recycling, as before.
-- * reset_demo additionally clears goals (seen celebrations cascade),
--   celebration preferences, simplified repayments and checkout practice
--   (badges and skips already go with their Chores and Schedules), then
--   seeds again. The goals ticket's trigger on the demo_reset entry is
--   dropped: it would delete the freshly seeded goal.
-- Decided with Codex (gpt-6.3-astra): practice success records a practice
-- expense in the Demo; separate demo_checkout_* Activity kinds; backdated
-- Demo memberships for report data; cleanup explicit in reset_demo.

insert into public.activity_kinds (kind) values
  ('demo_checkout_started'), ('demo_checkout_succeeded'), ('demo_checkout_cancelled'), ('demo_checkout_failed')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Checkout practice
-- ---------------------------------------------------------------------------

create table public.demo_checkout_practice (
  household_id uuid primary key references public.households (id) on delete cascade,
  purchaser_id uuid not null,
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'cancelled', 'failed')),
  currency text not null default 'INR',
  amount_minor bigint not null default 30000 check (amount_minor > 0),
  split text not null check (split in ('equal', 'exact')),
  -- [{member_id, amount}] in joining order, fixed when the split is confirmed.
  shares jsonb not null,
  expense_id uuid references public.expenses (id) on delete set null,
  started_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint demo_checkout_practice_purchaser foreign key (household_id, purchaser_id)
    references public.members (household_id, id) on delete cascade deferrable initially deferred
);

comment on table public.demo_checkout_practice is
  'A Demo household''s checkout practice (S5-T11). Demo only; never an order, attempt or entitlement. Written only by start_demo_checkout and finish_demo_checkout.';

alter table public.demo_checkout_practice enable row level security;
revoke insert, update, delete, truncate on public.demo_checkout_practice from anon, authenticated;
grant select on public.demo_checkout_practice to authenticated;
create policy demo_checkout_practice_select on public.demo_checkout_practice
  for select to authenticated using (public.can_see_household(household_id));

-- Practice rows belong to Demo households only, whoever writes them.
create function private.demo_checkout_practice_demo_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.households where id = new.household_id and is_demo) then
    raise exception 'demo_only';
  end if;
  return new;
end;
$$;

create trigger demo_checkout_practice_demo_only
  before insert or update of household_id on public.demo_checkout_practice
  for each row execute function private.demo_checkout_practice_demo_only();

-- The practice as the app shows it.
create function private.demo_practice_json(p_practice public.demo_checkout_practice)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when p_practice.household_id is null then null else jsonb_build_object(
    'status', p_practice.status,
    'purchaser_id', p_practice.purchaser_id,
    'currency', p_practice.currency,
    'amount', p_practice.amount_minor,
    'split', p_practice.split,
    'shares', p_practice.shares,
    'expense_id', p_practice.expense_id,
    'started_at', p_practice.started_at,
    'resolved_at', p_practice.resolved_at) end;
$$;

-- The acting Demo member (Household locked). Anything but a Demo household: not_allowed.
create function private.act_as_demo(p_actor uuid)
returns public.members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
begin
  v_actor := private.act_as(p_actor);
  if not exists (select 1 from public.households where id = v_actor.household_id and is_demo) then
    raise exception 'not_allowed';
  end if;
  return v_actor;
end;
$$;

-- {practice: {...} | null, preview: {roster_version, currency, amount, shares}}.
-- The Demo's owner only (not_allowed for anyone else and for real Households).
create function public.demo_checkout_status(p_household uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_practice public.demo_checkout_practice;
begin
  if p_household is null or not public.can_see_household(p_household)
     or not exists (select 1 from public.households where id = p_household and is_demo) then
    raise exception 'not_allowed';
  end if;
  select * into v_practice from public.demo_checkout_practice where household_id = p_household;
  return jsonb_build_object(
    'practice', private.demo_practice_json(v_practice),
    'preview', private.pro_purchase_preview(p_household));
end;
$$;

revoke execute on function public.demo_checkout_status(uuid) from public, anon;
grant execute on function public.demo_checkout_status(uuid) to authenticated;

-- Confirms the practice split and starts a pending practice checkout.
-- Returns {status: 'created' | 'existing', practice} or
-- {status: 'roster_changed', preview} (nothing saved). A pending practice is
-- returned as it is (coming back after closing the browser).
-- Codes: not_allowed (not a Demo household), practice_complete (already
-- succeeded: reset the Demo to practise again), not_inr, agreement_required,
-- invalid_split, invalid_participant, invalid_share, shares_mismatch.
create function public.start_demo_checkout(
  p_actor uuid,
  p_roster_version text,
  p_split text,
  p_participants uuid[],
  p_amounts bigint[],
  p_household_agreed boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_practice public.demo_checkout_practice;
  v_shares jsonb;
begin
  v_actor := private.act_as_demo(p_actor);
  select * into v_practice from public.demo_checkout_practice where household_id = v_actor.household_id;
  if v_practice.status = 'pending' then
    return jsonb_build_object('status', 'existing', 'practice', private.demo_practice_json(v_practice));
  end if;
  if v_practice.status = 'succeeded' then
    raise exception 'practice_complete';
  end if;
  if exists (select 1 from public.households where id = v_actor.household_id and currency <> 'INR') then
    raise exception 'not_inr';
  end if;
  if p_household_agreed is not true then
    raise exception 'agreement_required';
  end if;
  if p_roster_version is distinct from private.roster_version(v_actor.household_id) then
    return jsonb_build_object('status', 'roster_changed', 'preview', private.pro_purchase_preview(v_actor.household_id));
  end if;

  v_shares := private.build_shares(v_actor.household_id, private.pro_price_minor(), p_split, p_participants, p_amounts);
  if jsonb_array_length(v_shares) <> (
    select count(*) from public.members where household_id = v_actor.household_id and left_at is null
  ) then
    raise exception 'invalid_participant';
  end if;

  delete from public.demo_checkout_practice where household_id = v_actor.household_id;
  insert into public.demo_checkout_practice (household_id, purchaser_id, amount_minor, split, shares)
  values (v_actor.household_id, v_actor.id, private.pro_price_minor(), p_split, v_shares)
  returning * into v_practice;

  perform private.write_activity(v_actor.household_id, v_actor.id, 'demo_checkout_started',
    v_actor.display_name || ' started a practice checkout for Household Pro ('
      || private.money_label('INR', private.pro_price_minor()) || '), split between '
      || private.member_names(v_shares) || '. This is the Demo: nothing is paid and no payment service is contacted',
    p_snapshot => jsonb_build_object('shares', v_shares));
  return jsonb_build_object('status', 'created', 'practice', private.demo_practice_json(v_practice));
end;
$$;

revoke execute on function public.start_demo_checkout(uuid, text, text, uuid[], bigint[], boolean) from public, anon;
grant execute on function public.start_demo_checkout(uuid, text, text, uuid[], bigint[], boolean) to authenticated;

-- Ends the pending practice checkout as the purchaser chooses: 'success'
-- (records the practice Shared expense), 'cancel' or 'fail'. Repeating it
-- after the practice ended returns its outcome unchanged.
-- Returns {status, practice}. Codes: not_allowed, practice_not_found,
-- not_purchaser, invalid_outcome.
create function public.finish_demo_checkout(p_actor uuid, p_outcome text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_practice public.demo_checkout_practice;
  v_expense uuid;
  v_price text;
begin
  v_actor := private.act_as_demo(p_actor);
  select * into v_practice from public.demo_checkout_practice where household_id = v_actor.household_id;
  if v_practice.household_id is null then
    raise exception 'practice_not_found';
  end if;
  if v_practice.purchaser_id <> v_actor.id then
    raise exception 'not_purchaser';
  end if;
  if p_outcome is null or p_outcome not in ('success', 'cancel', 'fail') then
    raise exception 'invalid_outcome';
  end if;
  if v_practice.status <> 'pending' then
    return jsonb_build_object('status', v_practice.status, 'practice', private.demo_practice_json(v_practice));
  end if;

  v_price := private.money_label(v_practice.currency, v_practice.amount_minor);
  if p_outcome = 'success' then
    insert into public.expenses (household_id, payer_id, currency, total_minor, category, description, spent_on, split)
    values (v_actor.household_id, v_actor.id, v_practice.currency, v_practice.amount_minor, 'household',
            'Household Pro upgrade (practice)', private.household_today(v_actor.household_id), v_practice.split)
    returning id into v_expense;
    insert into public.expense_shares (household_id, expense_id, member_id, amount_minor, position)
    select v_actor.household_id, v_expense, (t.s->>'member_id')::uuid, (t.s->>'amount')::bigint, t.ord
    from jsonb_array_elements(v_practice.shares) with ordinality as t(s, ord);
    insert into public.expense_revisions (household_id, expense_id, version, kind, reason, snapshot, actor_member_id)
    values (v_actor.household_id, v_expense, 1, 'recorded', null, private.expense_snapshot(v_expense), v_actor.id);

    update public.demo_checkout_practice set status = 'succeeded', resolved_at = now(), expense_id = v_expense
    where household_id = v_actor.household_id
    returning * into v_practice;
    perform private.write_activity(v_actor.household_id, v_actor.id, 'demo_checkout_succeeded',
      'Practice checkout succeeded: ' || v_actor.display_name || ' paid ' || v_price
        || ' (simulated). Shared expense added: Household Pro upgrade (practice), split between '
        || private.member_names(v_practice.shares) || '. A real Household would now have Household Pro',
      p_snapshot => jsonb_build_object('expense_id', v_expense) || private.expense_snapshot(v_expense));
  else
    update public.demo_checkout_practice
    set status = case p_outcome when 'cancel' then 'cancelled' else 'failed' end, resolved_at = now()
    where household_id = v_actor.household_id
    returning * into v_practice;
    perform private.write_activity(v_actor.household_id, v_actor.id,
      case p_outcome when 'cancel' then 'demo_checkout_cancelled' else 'demo_checkout_failed' end,
      case p_outcome
        when 'cancel' then v_actor.display_name || ' cancelled the practice checkout. Nothing was paid'
        else 'The practice payment of ' || v_price || ' failed (simulated). Nothing was paid; '
          || v_actor.display_name || ' can try again' end);
  end if;
  return jsonb_build_object('status', v_practice.status, 'practice', private.demo_practice_json(v_practice));
end;
$$;

revoke execute on function public.finish_demo_checkout(uuid, text) from public, anon;
grant execute on function public.finish_demo_checkout(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Sample data
-- ---------------------------------------------------------------------------

drop trigger if exists activity_demo_reset_clears_goals on public.activity;
drop function if exists private.clear_demo_goals();

-- Loads the sample Chores, Schedules, goal, requests, expenses, repayments
-- and their history into an empty Demo household. The four Demo members must already exist.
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
  v_month2 date := (date_trunc('month', p_today) - interval '2 months')::date;
  v_month1 date := (date_trunc('month', p_today) - interval '1 month')::date;
  v_bedsheets uuid;
begin
  select * into v_you from public.members where household_id = p_household and demo_slot = 'you';
  select id into v_dev from public.members where household_id = p_household and demo_slot = 'dev';
  select id into v_priya from public.members where household_id = p_household and demo_slot = 'priya';
  select id into v_sam from public.members where household_id = p_household and demo_slot = 'sam';
  if v_you.id is null or v_dev is null or v_priya is null or v_sam is null then
    raise exception 'demo_members_missing';
  end if;

  -- The Demo members have lived together since a week before the month two
  -- months back, so the older sample expenses never make anyone a later joiner.
  update public.members set created_at = ((v_month2 - 7) + time '09:00') at time zone 'UTC'
  where household_id = p_household and demo_slot is not null;
  select * into v_you from public.members where id = v_you.id;

  -- Older shared expenses for the spending reports: one ₹1,200 bill paid by
  -- each Demo member, split equally, so every pair nets to zero.
  v_last := private.demo_last_activity(p_household);
  perform private.seed_demo_expense(p_household, v_dev, 120000, 'utilities', 'Electricity bill',
    v_month2 + 4, array[v_you.id, v_dev, v_priya, v_sam]);
  v_last := private.demo_backdate(p_household, v_last, ((v_month2 + 4) + time '19:00') at time zone 'UTC');
  perform private.seed_demo_expense(p_household, v_sam, 120000, 'food', 'Takeaway dinner',
    v_month2 + 11, array[v_you.id, v_dev, v_priya, v_sam]);
  v_last := private.demo_backdate(p_household, v_last, ((v_month2 + 11) + time '19:00') at time zone 'UTC');
  perform private.seed_demo_expense(p_household, v_you.id, 120000, 'groceries', 'Monthly groceries',
    v_month1 + 4, array[v_you.id, v_dev, v_priya, v_sam]);
  v_last := private.demo_backdate(p_household, v_last, ((v_month1 + 4) + time '19:00') at time zone 'UTC');
  perform private.seed_demo_expense(p_household, v_priya, 120000, 'household', 'Plumber visit',
    v_month1 + 11, array[v_you.id, v_dev, v_priya, v_sam]);
  v_last := private.demo_backdate(p_household, v_last, ((v_month1 + 11) + time '19:00') at time zone 'UTC');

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

  -- A custom Schedule (Pro): every 2 weeks on Tue and Fri, a Rotation group of
  -- you then Priya, from the Tuesday two weeks after the Demo week (so the
  -- Demo week's board stays as it is; the Schedules screen previews it).
  insert into public.schedules (
    household_id, name, room, effort, starts_on, generate_from, weekdays, interval_weeks,
    is_general, next_position, created_by
  ) values (
    p_household, 'Change bed sheets', 'Bedroom', 2, v_monday + 15, v_monday + 15, array[2, 5]::smallint[], 2,
    false, 1, v_you.id
  ) returning id into v_bedsheets;
  insert into public.schedule_rotations (household_id, schedule_id, member_id, position)
  values (p_household, v_bedsheets, v_you.id, 1), (p_household, v_bedsheets, v_priya, 2);
  perform private.write_activity(p_household, v_you.id, 'schedule_created',
    v_you.display_name || ' set up a Schedule: Change bed sheets '
      || private.recurrence_label(array[2, 5]::smallint[], 2)
      || ' from ' || private.date_label(v_monday + 15) || ', taking turns '
      || v_you.display_name || ' → Priya',
    p_changes => jsonb_build_object('schedule_id', v_bedsheets),
    p_created_at => now() - interval '39 minutes', p_actor_account => p_owner);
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

  -- The Demo week's goal (Pro target and reward): 6 of 28 Effort done so far.
  insert into public.household_goals (household_id, week_start, target_percent, reward, set_by)
  values (p_household, v_monday, 80, 'Choose movie night', v_priya);
  perform private.write_activity(p_household, v_priya, 'goal_set',
    format('Priya set %s goal: 80%% of the planned effort, reward: Choose movie night.',
      case when v_monday = private.week_start(p_today) then 'this week''s' else 'next week''s' end),
    p_created_at => now() - interval '32 minutes', p_actor_account => p_owner);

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
  -- Checkout practice, the weekly goals (seen celebrations go with them) and
  -- the Demo members' celebration preferences.
  delete from public.demo_checkout_practice where household_id = p_household;
  delete from public.household_goals where household_id = p_household;
  delete from public.celebration_preferences where household_id = p_household;
  -- Finance: Disputes, Shares, revisions, proposals and consents go with
  -- their expenses; repayments separately, then simplified repayments.
  delete from public.disputes where household_id = p_household;
  delete from public.settlements where household_id = p_household;
  delete from public.simplified_repayments where household_id = p_household;
  delete from public.expense_proposals where household_id = p_household;
  delete from public.expenses where household_id = p_household;
  -- Badges go with their Chores; Rotations and skips with their Schedules.
  delete from public.chores where household_id = p_household;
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
