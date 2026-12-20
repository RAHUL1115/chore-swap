-- Spec 5 (#29): fixes from the Spec 5 review (Codex, Spec and Standards axes).
-- Design: docs/specs/01-database-design.md ("Spec 5 review fixes").
--
-- Checkout and finalization
-- * The Household currency can't change while a purchase is past checkout
--   (pending, verified, review_required) or a payment issue is open; every
--   finalization rechecks the currency under the lock (currency_changed:
--   manual review), and finalize_pro_purchase refuses outright.
-- * An observation an operator already handled (same kind, same payment) is
--   dropped before it changes the attempt; a paid observation promotes an
--   attempt held for review once nothing about the order is open, and
--   finalize_pro_order promotes it too.
-- * Checkout eligibility (archive, Pro, open issues) is rechecked before an
--   unsent attempt is sent (claim_pro_init) and before a pending checkout is
--   resumed (begin_pro_checkout): an unsent attempt ends the order
--   (checkout_not_sent); a sent one keeps being verified, but its checkout
--   page isn't handed out again.
-- * Zero Shares: a snapshot Member with a zero Share who left (or rejoined
--   after the split was agreed) no longer blocks finalization, and the
--   finalized expense omits their zero Share. Non-zero departures still go to
--   the purchaser's review.
-- * The purchaser's review: review_resolvable needs the purchaser to be a
--   current Member (a departed purchaser's review is manual until they
--   rejoin). The order JSON carries review_participants (who may share the
--   cost now, the same rule resolve_pro_review applies), review_keepable and
--   replaceable (an initiated order that is stale or expired: anyone may
--   confirm a fresh split).
-- * Scheduled verification stops once an attempt's budget is used up, until
--   an operator resets it (resolve_pro_issue); Members' refreshes are
--   unaffected.
-- * Webhook events that couldn't be matched or verified stay queued for the
--   reconcile (defer_pro_webhook_event); after 10 tries they are closed as
--   'exhausted:<last outcome>' and counted in pro_purchase_metrics.
-- * Monitoring: pro_event_counts (day, event, count) for offer views, report
--   views and CSV exports (no ids), plus checkout starts, verified upgrades
--   and feature adoption counted in pro_purchase_metrics.
-- * private.build_shares refuses multi-dimensional arrays (confirm_pro_purchase,
--   resolve_pro_review and every expense write go through it).
--
-- Elsewhere
-- * spending_export: a whole CSV export in one statement (one snapshot);
--   spending_records gains p_also_member (a drill-down within a Member filter).
-- * claim_goal_celebration: claims a goal's celebration for one Member
--   atomically (true once).
-- * Celebration preferences and seen marks are readable only by their Member.
-- * former_household lists the names of the parties to pending simplified
--   repayments the Former Member is part of.

-- ---------------------------------------------------------------------------
-- Shares: one-dimensional arrays only
-- ---------------------------------------------------------------------------

-- Spec 4's build_shares (20261219233318), unchanged except the guard: a
-- multi-dimensional array would be read by one subscript (null Shares).
create or replace function private.build_shares(
  p_household uuid, p_total bigint, p_split text, p_participants uuid[], p_amounts bigint[], p_expense uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count integer := coalesce(cardinality(p_participants), 0);
  v_shares jsonb;
begin
  if p_split is null or p_split not in ('equal', 'exact') then
    raise exception 'invalid_split';
  end if;
  if coalesce(array_ndims(p_participants), 1) > 1 then
    raise exception 'invalid_participant';
  end if;
  if coalesce(array_ndims(p_amounts), 1) > 1 then
    raise exception 'invalid_share';
  end if;
  if v_count = 0 or v_count <> (select count(distinct x) from unnest(p_participants) x)
     or v_count <> (
       select count(*) from public.members m
       where m.household_id = p_household and m.id = any (p_participants)
         and (m.left_at is null or exists (
           select 1 from public.expense_shares es where es.expense_id = p_expense and es.member_id = m.id
         ))
     ) then
    raise exception 'invalid_participant';
  end if;

  if p_split = 'exact' then
    if coalesce(cardinality(p_amounts), 0) <> v_count or exists (select 1 from unnest(p_amounts) a where a is null or a < 0) then
      raise exception 'invalid_share';
    end if;
    if (select sum(a) from unnest(p_amounts) a) <> p_total then
      raise exception 'shares_mismatch';
    end if;
  end if;

  select jsonb_agg(jsonb_build_object('member_id', o.id, 'amount', o.amount) order by o.rn)
  into v_shares
  from (
    select m.id, row_number() over (order by m.created_at, m.colour, m.id) as rn,
      case when p_split = 'equal'
        then p_total / v_count
             + case when row_number() over (order by m.created_at, m.colour, m.id) <= p_total % v_count then 1 else 0 end
        else p_amounts[array_position(p_participants, m.id)]
      end as amount
    from public.members m
    where m.household_id = p_household and m.id = any (p_participants)
  ) o;

  if exists (
    select 1 from jsonb_array_elements(v_shares) s
    join public.members m on m.id = (s->>'member_id')::uuid
    join public.expense_shares es on es.expense_id = p_expense and es.member_id = m.id
    where m.left_at is not null and (s->>'amount')::bigint > es.amount_minor
  ) then
    raise exception 'former_share_raised';
  end if;
  return v_shares;
end;
$$;

-- ---------------------------------------------------------------------------
-- Currency: fixed while a purchase is past checkout
-- ---------------------------------------------------------------------------

-- Spec 4's set_household_currency, plus: no change while a Pro purchase is
-- past checkout or a payment issue is open (its expense will be in the
-- order's currency).
create or replace function public.set_household_currency(p_actor uuid, p_currency text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_household public.households;
begin
  v_actor := private.act_as(p_actor);
  if not exists (select 1 from public.currencies where code = p_currency) then
    raise exception 'invalid_currency';
  end if;
  select * into v_household from public.households where id = v_actor.household_id;
  if v_household.currency = p_currency then
    return;
  end if;
  if exists (select 1 from public.expenses where household_id = v_household.id)
     or exists (select 1 from public.expense_proposals where household_id = v_household.id and status = 'pending') then
    raise exception 'currency_locked';
  end if;
  if exists (select 1 from public.pro_orders where household_id = v_household.id and status in ('pending', 'verified', 'review_required'))
     or exists (select 1 from public.pro_payment_issues where household_id = v_household.id and resolved_at is null) then
    raise exception 'purchase_in_progress';
  end if;
  update public.households set currency = p_currency where id = v_household.id;
  perform private.write_activity(v_household.id, v_actor.id, 'currency_set',
    v_actor.display_name || ' set the Household currency to ' || p_currency);
end;
$$;

-- ---------------------------------------------------------------------------
-- Issues, snapshot Shares and the order as the app shows it
-- ---------------------------------------------------------------------------

alter table public.pro_payment_issues drop constraint pro_payment_issues_kind_check;
alter table public.pro_payment_issues add constraint pro_payment_issues_kind_check check (kind in (
  'household_archived', 'purchaser_left', 'member_left',
  'amount_mismatch', 'currency_mismatch', 'reference_mismatch', 'payment_id_conflict',
  'duplicate_payment', 'late_success', 'already_pro', 'conflicting_payment',
  'unverifiable_attempt', 'verification_exhausted', 'currency_changed'));

-- A snapshot Member who may share the cost now: still a Member, and a Member
-- since before the split was agreed (the purchaser always may).
create function private.pro_share_eligible(p_order public.pro_orders, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.id = p_member and m.household_id = p_order.household_id and m.left_at is null
      and (m.id = p_order.purchaser_id or private.member_since(m.id) <= p_order.agreed_at));
$$;

-- The confirmed snapshot as it can be finalized: every Share, except a zero
-- Share of a Member who can't share the cost any more (nothing to assign).
create function private.pro_snapshot_shares(p_order public.pro_orders)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('member_id', s.member_id, 'amount', s.amount_minor) order by s.position), '[]'::jsonb)
  from public.pro_order_shares s
  where s.order_id = p_order.id
    and (s.amount_minor > 0 or private.pro_share_eligible(p_order, s.member_id));
$$;

-- The Members the purchaser may give a Share in their review, in snapshot order.
create function private.pro_review_participants(p_order public.pro_orders)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(s.member_id order by s.position), '{}'::uuid[])
  from public.pro_order_shares s
  where s.order_id = p_order.id and private.pro_share_eligible(p_order, s.member_id);
$$;

create or replace function private.pro_order_json(p_order public.pro_orders)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_order.id,
    'reference', p_order.reference,
    'status', p_order.status,
    'purchaser_id', p_order.purchaser_id,
    'amount', p_order.amount_minor,
    'currency', p_order.currency,
    'split', p_order.split,
    'created_at', p_order.created_at,
    'updated_at', p_order.updated_at,
    'expires_at', p_order.expires_at,
    'checkout_started_at', p_order.checkout_started_at,
    'verified_at', p_order.verified_at,
    'finalized_at', p_order.finalized_at,
    'resolved_at', p_order.resolved_at,
    'cancel_reason', p_order.cancel_reason,
    'failure_reason', p_order.failure_reason,
    'review_reason', p_order.review_reason,
    'review_resolvable', p_order.status = 'review_required'
      and private.pro_paid_evidence(p_order.id)
      and exists (select 1 from public.members m where m.id = p_order.purchaser_id and m.left_at is null)
      and exists (select 1 from public.households h where h.id = p_order.household_id and h.currency = p_order.currency)
      and exists (select 1 from public.pro_payment_issues i where i.order_id = p_order.id and i.resolved_at is null and private.payer_issue_kind(i.kind))
      and not exists (
        select 1 from public.pro_payment_issues i
        where i.household_id = p_order.household_id and i.resolved_at is null
          and (i.order_id <> p_order.id or not private.payer_issue_kind(i.kind))),
    'review_participants', case when p_order.status = 'review_required' then to_jsonb(private.pro_review_participants(p_order)) else '[]'::jsonb end,
    'review_keepable', p_order.status = 'review_required' and not exists (
      select 1 from public.pro_order_shares s
      where s.order_id = p_order.id and s.amount_minor > 0 and not private.pro_share_eligible(p_order, s.member_id)),
    'replaceable', p_order.status = 'initiated'
      and (p_order.roster_version <> private.roster_version(p_order.household_id) or p_order.expires_at <= now()),
    'expense_id', (select e.id from public.expenses e where e.pro_order_id = p_order.id),
    'roster_current', p_order.roster_version = private.roster_version(p_order.household_id),
    'shares', (
      select coalesce(jsonb_agg(jsonb_build_object('member_id', s.member_id, 'amount', s.amount_minor) order by s.position), '[]'::jsonb)
      from public.pro_order_shares s where s.order_id = p_order.id),
    'attempts', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'attempt_no', a.attempt_no, 'status', a.status, 'created_at', a.created_at, 'completed_at', a.completed_at)
        order by a.attempt_no), '[]'::jsonb)
      from public.pro_payment_attempts a where a.order_id = p_order.id));
$$;

-- Why a verified order can't be finalized with its confirmed snapshot now,
-- or null. A zero-Share Member's departure doesn't block.
create or replace function private.pro_finalize_blocker(p_order public.pro_orders)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (
      select 1 from public.pro_payment_issues i
      where i.household_id = p_order.household_id and i.order_id <> p_order.id and i.resolved_at is null
    ) then 'conflicting_payment'
    when exists (select 1 from public.households h where h.id = p_order.household_id and h.currency <> p_order.currency)
      then 'currency_changed'
    when exists (select 1 from public.households h where h.id = p_order.household_id and h.archived_at is not null)
      then 'household_archived'
    when exists (
      select 1 from public.members m where m.id = p_order.purchaser_id
        and (m.left_at is not null or private.member_since(m.id) > p_order.agreed_at)
    ) then 'purchaser_left'
    when exists (
      select 1 from public.pro_order_shares s
      where s.order_id = p_order.id and s.amount_minor > 0 and not private.pro_share_eligible(p_order, s.member_id)
    ) then 'member_left'
    when exists (select 1 from public.household_entitlements e where e.household_id = p_order.household_id)
      then 'already_pro'
  end;
$$;

-- S5-T4's finalization transaction, unchanged except that it refuses a
-- Household whose currency is no longer the order's.
create or replace function private.finalize_pro_purchase(p_order public.pro_orders, p_split text, p_shares jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payer public.members;
  v_expense uuid;
  v_today date := private.household_today(p_order.household_id);
begin
  if exists (select 1 from public.households where id = p_order.household_id and currency <> p_order.currency) then
    raise exception 'currency_changed';
  end if;
  select * into v_payer from public.members where id = p_order.purchaser_id;
  insert into public.household_entitlements (household_id, source, purchase_id)
  values (p_order.household_id, 'purchase', p_order.id);

  insert into public.expenses (household_id, payer_id, currency, total_minor, category, description, spent_on, split, pro_order_id)
  values (p_order.household_id, v_payer.id, p_order.currency, p_order.amount_minor, 'household',
          'Household Pro upgrade', v_today, p_split, p_order.id)
  returning id into v_expense;
  insert into public.expense_shares (household_id, expense_id, member_id, amount_minor, position)
  select p_order.household_id, v_expense, (t.s->>'member_id')::uuid, (t.s->>'amount')::bigint, t.ord
  from jsonb_array_elements(p_shares) with ordinality as t(s, ord);
  insert into public.expense_revisions (household_id, expense_id, version, kind, reason, snapshot, actor_member_id)
  values (p_order.household_id, v_expense, 1, 'recorded', null, private.expense_snapshot(v_expense), v_payer.id);

  update public.pro_orders set status = 'finalized', finalized_at = now(), resolved_at = now(),
    verified_at = coalesce(verified_at, now())
  where id = p_order.id;

  perform private.write_activity(p_order.household_id, v_payer.id, 'pro_purchase_finalized',
    v_payer.display_name || ' upgraded the Household to Household Pro (simulated payment, '
      || private.money_label(p_order.currency, p_order.amount_minor) || '). Shared expense added: Household Pro upgrade, split between '
      || private.member_names(p_shares),
    p_snapshot => jsonb_build_object('order_id', p_order.id, 'reference', p_order.reference, 'expense_id', v_expense)
      || private.expense_snapshot(v_expense),
    p_actor_account => null);
  return v_expense;
end;
$$;

-- ---------------------------------------------------------------------------
-- Observations
-- ---------------------------------------------------------------------------

-- S5-T4's apply_pro_observation (20261220020616) with two changes:
-- * mismatches an operator already resolved for this payment are dropped
--   before anything changes (a replay can't strand the attempt);
-- * a paid observation promotes an attempt held for review when nothing
--   about the order is open.
create or replace function private.apply_pro_observation(
  p_attempt public.pro_payment_attempts,
  p_payment_id text,
  p_status text,
  p_provider_status text,
  p_amount bigint,
  p_currency text,
  p_reference text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.pro_orders;
  v_kinds text[] := '{}';
  v_kind text;
  v_result text;
begin
  select * into v_order from public.pro_orders where id = p_attempt.order_id;
  update public.pro_payment_attempts
  set provider_status = left(p_provider_status, 64), last_check_result = 'observed', last_checked_at = now()
  where id = p_attempt.id;

  if p_attempt.provider_payment_id is null then
    if exists (select 1 from public.pro_payment_attempts where provider = 'mockgateway' and provider_payment_id = p_payment_id) then
      return private.flag_pro_issue(v_order, p_attempt.id, 'payment_id_conflict', p_payment_id);
    end if;
    if not private.link_pro_payment(p_attempt.id, p_payment_id) then
      return private.flag_pro_issue(v_order, p_attempt.id, 'payment_id_conflict', p_payment_id);
    end if;
    p_attempt.provider_payment_id := p_payment_id;
  elsif p_attempt.provider_payment_id <> p_payment_id then
    return private.flag_pro_issue(v_order, p_attempt.id, 'payment_id_conflict', p_payment_id);
  end if;

  if p_amount is distinct from v_order.amount_minor then v_kinds := array_append(v_kinds, 'amount_mismatch'); end if;
  if p_currency is distinct from v_order.currency then v_kinds := array_append(v_kinds, 'currency_mismatch'); end if;
  if p_reference is not null and p_reference <> v_order.reference then v_kinds := array_append(v_kinds, 'reference_mismatch'); end if;
  -- Already handled for this very payment (dismissed, reconciled, refunded).
  select coalesce(array_agg(k), '{}') into v_kinds
  from unnest(v_kinds) k
  where not exists (
    select 1 from public.pro_payment_issues i
    where i.order_id = v_order.id and i.kind = k and i.provider_payment_id = p_payment_id and i.resolved_at is not null);
  if cardinality(v_kinds) > 0 then
    if p_attempt.status in ('created', 'pending', 'uncertain') then
      update public.pro_payment_attempts set status = 'review_required' where id = p_attempt.id;
    end if;
    foreach v_kind in array v_kinds loop
      select * into v_order from public.pro_orders where id = v_order.id;
      v_result := private.flag_pro_issue(v_order, p_attempt.id, v_kind, p_payment_id);
    end loop;
    return 'review_required';
  end if;

  if p_status = 'paid' then
    -- The refunded payment's old result, seen again: already handled.
    if p_attempt.refunded_at is not null then
      return 'ignored';
    end if;
    if v_order.status = 'finalized' then
      if p_attempt.status = 'paid' then
        return 'finalized';
      end if;
      return private.flag_pro_issue(v_order, p_attempt.id, 'duplicate_payment', p_payment_id);
    end if;
    update public.pro_payment_attempts
    set paid_observed_at = coalesce(paid_observed_at, now()), verified_amount_minor = p_amount, verified_currency = p_currency,
        completed_at = coalesce(completed_at, now()),
        status = case when status in ('failed', 'cancelled') then 'review_required'
                      when status = 'review_required' and (v_order.status not in ('pending', 'verified') or exists (
                        select 1 from public.pro_payment_issues i where i.order_id = v_order.id and i.resolved_at is null))
                        then 'review_required'
                      else 'paid' end
    where id = p_attempt.id;
    if v_order.status in ('pending', 'verified') then
      update public.pro_orders set status = 'verified', verified_at = coalesce(verified_at, now()) where id = v_order.id;
      return 'verified';
    elsif v_order.status = 'review_required' then
      update public.pro_orders set verified_at = coalesce(verified_at, now()) where id = v_order.id;
      return 'review_required';
    else
      -- failed or cancelled: a late success. Never finalized by itself.
      return private.flag_pro_issue(v_order, p_attempt.id, 'late_success', p_payment_id);
    end if;
  end if;

  if p_status in ('failed', 'cancelled') then
    -- Only a pending order, whose attempt hasn't been seen paid, fails.
    if v_order.status = 'pending' and p_attempt.status in ('created', 'pending', 'uncertain') then
      update public.pro_payment_attempts
      set status = p_status, failure_reason = left(p_provider_status, 64), completed_at = now()
      where id = p_attempt.id;
      update public.pro_orders
      set status = 'failed', resolved_at = now(),
          failure_reason = case p_status when 'failed' then 'payment_failed' else 'payment_cancelled' end
      where id = v_order.id returning * into v_order;
      perform private.pro_failed_activity(v_order,
        case p_status when 'failed' then ': the payment failed' else ': the payment was cancelled' end);
      return 'failed';
    end if;
    return 'ignored';
  end if;

  -- pending, authorized or unknown: a payment exists, not final yet.
  if p_attempt.status in ('created', 'uncertain') then
    update public.pro_payment_attempts set status = 'pending' where id = p_attempt.id;
  end if;
  return case when v_order.status in ('pending', 'verified') then 'pending' else 'ignored' end;
end;
$$;

-- S5-T4's finalize_pro_order, plus: a paid attempt held for review is
-- promoted when nothing about the order is open; the snapshot leaves out
-- zero Shares nobody can hold any more; the currency is rechecked (blocker).
create or replace function public.finalize_pro_order(p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.pro_orders;
  v_blocker text;
begin
  v_order := private.lock_pro_order(p_order);
  if v_order.status <> 'verified' then
    return jsonb_build_object('status', v_order.status, 'reason', v_order.review_reason);
  end if;
  if not exists (select 1 from public.pro_payment_attempts where order_id = v_order.id and status = 'paid' and refunded_at is null) then
    if not private.pro_paid_evidence(v_order.id)
       or exists (select 1 from public.pro_payment_issues where order_id = v_order.id and resolved_at is null) then
      return jsonb_build_object('status', v_order.status, 'reason', null);
    end if;
    update public.pro_payment_attempts set status = 'paid'
    where order_id = v_order.id and paid_observed_at is not null and refunded_at is null and status = 'review_required';
  end if;
  v_blocker := private.pro_finalize_blocker(v_order);
  if v_blocker is not null then
    return jsonb_build_object('status', private.flag_pro_issue(v_order, null, v_blocker), 'reason', v_blocker);
  end if;
  perform private.finalize_pro_purchase(v_order, v_order.split, private.pro_snapshot_shares(v_order));
  return jsonb_build_object('status', 'finalized', 'reason', null);
end;
$$;

-- ---------------------------------------------------------------------------
-- Starting and resuming checkout
-- ---------------------------------------------------------------------------

-- Ends a pending order whose one attempt was never sent: nothing can exist at
-- the gateway (caller holds the lock).
create function private.end_unsent_checkout(p_order public.pro_orders, p_attempt uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.pro_orders;
begin
  update public.pro_payment_attempts set status = 'failed', failure_reason = 'not_sent', completed_at = now()
  where id = p_attempt and init_sent_at is null and status = 'created';
  update public.pro_orders set status = 'failed', failure_reason = 'checkout_not_sent', resolved_at = now()
  where id = p_order.id and status = 'pending'
  returning * into v_order;
  if v_order.id is not null then
    perform private.pro_failed_activity(v_order, ': checkout never opened');
  end if;
end;
$$;

-- S5-T4's begin_pro_checkout, plus: resuming a pending checkout rechecks the
-- Household first. Not eligible any more (archived, already Pro, a payment
-- under review): an unsent attempt ends the order; a sent one keeps being
-- verified, but its checkout page isn't handed out.
create or replace function public.begin_pro_checkout(p_account uuid, p_actor uuid, p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_order public.pro_orders;
  v_checkout text;
  v_attempt public.pro_payment_attempts;
  v_status text;
begin
  v_actor := private.act_as_account(p_account, p_actor);
  select * into v_order from public.pro_orders where id = p_order and household_id = v_actor.household_id;
  if v_order.id is null then
    raise exception 'order_not_found';
  end if;
  if v_order.purchaser_id <> v_actor.id then
    raise exception 'not_purchaser';
  end if;
  if v_order.status = 'cancelled' then
    return jsonb_build_object('status', 'cancelled', 'order', private.pro_order_json(v_order));
  end if;

  if v_order.status = 'initiated' then
    v_checkout := private.pro_checkout_status(v_actor.household_id);
    if v_checkout <> 'available' then
      if v_checkout <> 'under_review' then
        perform private.cancel_initiated_order(v_order,
          case v_checkout when 'archived' then 'household_archived' when 'already_pro' then 'already_pro' else 'not_inr' end, v_actor);
      end if;
      return jsonb_build_object('status', case v_checkout when 'archived' then 'household_archived' else v_checkout end);
    end if;
    if v_order.roster_version <> private.roster_version(v_actor.household_id)
       or (select coalesce(sum(amount_minor), -1) from public.pro_order_shares where order_id = v_order.id) <> v_order.amount_minor
       or exists (
         select 1 from public.members m
         where m.household_id = v_actor.household_id and m.left_at is null
           and not exists (select 1 from public.pro_order_shares s where s.order_id = v_order.id and s.member_id = m.id)
       ) then
      perform private.cancel_initiated_order(v_order, 'roster_changed', v_actor);
      return jsonb_build_object('status', 'roster_changed', 'preview', private.pro_purchase_preview(v_actor.household_id));
    end if;
    if v_order.expires_at <= clock_timestamp() then
      perform private.cancel_initiated_order(v_order, 'expired', v_actor);
      return jsonb_build_object('status', 'expired');
    end if;

    insert into public.pro_payment_attempts (household_id, order_id, attempt_no, next_check_at)
    values (v_actor.household_id, v_order.id, 1, now() + interval '1 minute')
    returning * into v_attempt;
    update public.pro_orders set status = 'pending', checkout_started_at = now()
    where id = v_order.id returning * into v_order;
    perform private.write_activity(v_actor.household_id, v_actor.id, 'pro_checkout_started',
      v_actor.display_name || ' started the simulated checkout for ' || private.pro_order_label(v_order),
      p_snapshot => jsonb_build_object('order_id', v_order.id, 'reference', v_order.reference),
      p_actor_account => p_account);
    v_status := 'started';
  else
    select * into v_attempt from public.pro_payment_attempts where order_id = v_order.id order by attempt_no desc limit 1;
    if v_order.status = 'pending' then
      v_checkout := private.pro_checkout_status(v_actor.household_id);
      if v_checkout <> 'available' then
        if v_attempt.id is not null and v_attempt.init_sent_at is null and v_attempt.status = 'created' then
          perform private.end_unsent_checkout(v_order, v_attempt.id);
        end if;
        return jsonb_build_object('status', case v_checkout when 'archived' then 'household_archived' else v_checkout end);
      end if;
    end if;
    v_status := v_order.status;
  end if;

  return jsonb_build_object('status', v_status, 'order', private.pro_order_json(v_order),
    'attempt', case when v_attempt.id is not null then jsonb_build_object(
      'id', v_attempt.id, 'attempt_no', v_attempt.attempt_no, 'status', v_attempt.status,
      'idempotency_key', v_attempt.idempotency_key, 'reference', v_order.reference,
      'amount', v_order.amount_minor, 'currency', v_order.currency,
      'sent', v_attempt.init_sent_at is not null,
      'checkout_url', case when v_order.status = 'pending' and v_attempt.status = 'pending' then v_attempt.checkout_url end) end);
end;
$$;

-- S5-T4's claim_pro_init, plus: the Household must still be eligible right
-- before the one gateway call; otherwise the unsent attempt ends the order.
create or replace function public.claim_pro_init(p_attempt uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.pro_payment_attempts;
  v_order public.pro_orders;
begin
  select * into v_attempt from public.pro_payment_attempts where id = p_attempt;
  if v_attempt.id is null then
    raise exception 'attempt_not_found';
  end if;
  v_order := private.lock_pro_order(v_attempt.order_id);
  select * into v_attempt from public.pro_payment_attempts where id = p_attempt;
  if v_attempt.init_sent_at is not null or v_attempt.status <> 'created' or v_order.status <> 'pending' then
    return jsonb_build_object('send', false, 'status', v_attempt.status);
  end if;
  if private.pro_checkout_status(v_order.household_id) <> 'available' then
    perform private.end_unsent_checkout(v_order, v_attempt.id);
    return jsonb_build_object('send', false, 'status', 'failed');
  end if;
  update public.pro_payment_attempts set init_sent_at = now(), next_check_at = now() + interval '2 minutes'
  where id = p_attempt;
  return jsonb_build_object('send', true, 'idempotency_key', v_attempt.idempotency_key, 'reference', v_order.reference,
    'amount', v_order.amount_minor, 'currency', v_order.currency);
end;
$$;

-- ---------------------------------------------------------------------------
-- Scheduled checks: bounded
-- ---------------------------------------------------------------------------

-- S5-T4's claim_pro_checks (20261220020616), plus: the scheduled run skips
-- attempts whose budget is used up (12 checks or 48 hours since the window
-- started) until an operator resets it. A Member's refresh still checks.
create or replace function public.claim_pro_checks(p_household uuid default null, p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_order public.pro_orders;
  v_attempt public.pro_payment_attempts;
  v_checks jsonb := '[]'::jsonb;
begin
  -- Escalate by age, one attempt at a time under its Household's lock.
  for v_row in
    select a.id, a.order_id from public.pro_payment_attempts a
    join public.pro_orders o on o.id = a.order_id
    where (p_household is null or a.household_id = p_household)
      and o.status in ('pending', 'verified')
      and ((a.status = 'created' and (a.init_sent_at is not null and a.init_sent_at < now() - interval '2 minutes'
                                      or a.init_sent_at is null and a.created_at < now() - interval '24 hours'))
        or (a.status in ('pending', 'uncertain') and a.provider_payment_id is null
            and coalesce(a.init_sent_at, a.created_at) < now() - interval '24 hours')
        or (a.status in ('pending', 'uncertain') and a.provider_payment_id is not null
            and (a.check_count >= 12 or coalesce(a.verify_window_from, a.init_sent_at, a.created_at) < now() - interval '48 hours')))
    limit 100
  loop
    v_order := private.lock_pro_order(v_row.order_id);
    select * into v_attempt from public.pro_payment_attempts where id = v_row.id;
    if v_attempt.status = 'created' and v_attempt.init_sent_at is null and v_order.status = 'pending'
       and v_attempt.created_at < now() - interval '24 hours' then
      -- Begun but never sent: nothing can exist at the gateway.
      perform private.end_unsent_checkout(v_order, v_attempt.id);
    elsif v_attempt.status = 'created' and v_attempt.init_sent_at < now() - interval '2 minutes' then
      -- Sent, answer never recorded: a payment may exist.
      update public.pro_payment_attempts set status = 'uncertain', failure_reason = 'init_unrecorded' where id = v_attempt.id;
    elsif v_attempt.status in ('pending', 'uncertain') and v_order.status in ('pending', 'verified') then
      if v_attempt.provider_payment_id is null then
        perform private.flag_pro_issue(v_order, v_attempt.id, 'unverifiable_attempt');
      elsif v_attempt.check_count >= 12 or coalesce(v_attempt.verify_window_from, v_attempt.init_sent_at, v_attempt.created_at) < now() - interval '48 hours' then
        perform private.flag_pro_issue(v_order, v_attempt.id, 'verification_exhausted');
      end if;
    end if;
  end loop;

  for v_row in
    select a.id, a.provider_payment_id from public.pro_payment_attempts a
    join public.pro_orders o on o.id = a.order_id
    where a.provider_payment_id is not null and a.status in ('pending', 'uncertain', 'review_required')
      and o.status in ('pending', 'review_required')
      and (p_household is null and coalesce(a.next_check_at, now()) <= now()
             and a.check_count < 12
             and coalesce(a.verify_window_from, a.init_sent_at, a.created_at) >= now() - interval '48 hours'
           or a.household_id = p_household and coalesce(a.last_checked_at, '-infinity') < now() - interval '5 seconds')
    order by a.next_check_at nulls first
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update of a skip locked
  loop
    -- Only scheduled checks count toward the budget and move the backoff.
    if p_household is null then
      update public.pro_payment_attempts
      set check_count = check_count + 1, last_checked_at = now(), next_check_at = now() + private.pro_check_delay(check_count)
      where id = v_row.id;
    else
      update public.pro_payment_attempts set last_checked_at = now() where id = v_row.id;
    end if;
    v_checks := v_checks || jsonb_build_object('attempt_id', v_row.id, 'payment_id', v_row.provider_payment_id);
  end loop;

  return jsonb_build_object('checks', v_checks, 'finalize', (
    select coalesce(jsonb_agg(o.id), '[]'::jsonb) from public.pro_orders o
    where o.status = 'verified' and (p_household is null or o.household_id = p_household)));
end;
$$;

-- ---------------------------------------------------------------------------
-- The purchaser's review
-- ---------------------------------------------------------------------------

-- S5-T4's resolve_pro_review (20261220020616), plus: keeping the snapshot
-- leaves out zero Shares nobody can hold; a changed Household currency needs
-- manual review.
create or replace function public.resolve_pro_review(
  p_actor uuid,
  p_order uuid,
  p_split text default null,
  p_participants uuid[] default null,
  p_amounts bigint[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_order public.pro_orders;
  v_split text;
  v_shares jsonb;
begin
  v_actor := private.act_as(p_actor);
  select * into v_order from public.pro_orders where id = p_order and household_id = v_actor.household_id;
  if v_order.id is null then
    raise exception 'order_not_found';
  end if;
  if v_order.purchaser_id <> v_actor.id then
    raise exception 'not_purchaser';
  end if;
  if v_order.status <> 'review_required' then
    raise exception 'not_in_review';
  end if;
  if not private.pro_paid_evidence(v_order.id)
     or not exists (
       select 1 from public.pro_payment_issues i
       where i.order_id = v_order.id and i.resolved_at is null and private.payer_issue_kind(i.kind))
     or exists (
       select 1 from public.pro_payment_issues i
       where i.household_id = v_order.household_id and i.resolved_at is null
         and (i.order_id <> v_order.id or not private.payer_issue_kind(i.kind)))
     or exists (select 1 from public.household_entitlements where household_id = v_order.household_id)
     or exists (select 1 from public.households where id = v_order.household_id and currency <> v_order.currency) then
    raise exception 'needs_manual_review';
  end if;
  if exists (select 1 from public.households where id = v_order.household_id and archived_at is not null) then
    raise exception 'household_archived';
  end if;

  if p_split is null then
    v_split := v_order.split;
    v_shares := private.pro_snapshot_shares(v_order);
  else
    v_split := p_split;
    v_shares := private.build_shares(v_order.household_id, v_order.amount_minor, p_split, p_participants, p_amounts);
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_shares) x
    where not private.pro_share_eligible(v_order, (x->>'member_id')::uuid)
  ) then
    raise exception 'invalid_participant';
  end if;

  update public.pro_payment_issues
  set resolved_at = now(), resolution = 'payer_resolved', resolved_by = 'member:' || v_actor.id::text,
      resolution_note = case when p_split is null then 'kept the confirmed split' else 'confirmed a revised split' end
  where order_id = v_order.id and resolved_at is null;
  update public.pro_payment_attempts set status = 'paid'
  where order_id = v_order.id and paid_observed_at is not null and refunded_at is null and status = 'review_required';
  update public.pro_orders set status = 'verified' where id = v_order.id returning * into v_order;
  perform private.finalize_pro_purchase(v_order, v_split, v_shares);
  return jsonb_build_object('status', 'finalized');
end;
$$;

-- ---------------------------------------------------------------------------
-- Webhook events: bounded retries, then escalation
-- ---------------------------------------------------------------------------

-- An event that couldn't be matched or verified yet: left for the reconcile,
-- with why.
create function public.defer_pro_webhook_event(p_event uuid, p_outcome text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.pro_webhook_events set outcome = left(p_outcome, 64) where id = p_event and processed_at is null;
$$;

-- S5-T4's claim_pro_webhook_events, plus: events out of tries are closed as
-- 'exhausted:<last outcome>' (counted in pro_purchase_metrics) instead of
-- staying unprocessed for ever.
create or replace function public.claim_pro_webhook_events(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows jsonb := '[]'::jsonb;
  v_row record;
begin
  update public.pro_webhook_events
  set processed_at = now(), outcome = left('exhausted:' || coalesce(outcome, 'none'), 64)
  where processed_at is null and process_attempts >= 10;

  for v_row in
    select id, payment_id_hint from public.pro_webhook_events
    where processed_at is null and received_at < now() - interval '1 minute' and process_attempts < 10
    order by received_at
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update skip locked
  loop
    update public.pro_webhook_events set process_attempts = process_attempts + 1 where id = v_row.id;
    v_rows := v_rows || jsonb_build_object('id', v_row.id, 'payment_id_hint', v_row.payment_id_hint);
  end loop;
  return v_rows;
end;
$$;

-- ---------------------------------------------------------------------------
-- Monitoring
-- ---------------------------------------------------------------------------

-- Aggregate event counts per day: no Household, Member, Account or payment.
create table public.pro_event_counts (
  day date not null,
  event text not null check (event in ('offer_view', 'report_view', 'csv_export')),
  count bigint not null default 0,
  primary key (day, event)
);
alter table public.pro_event_counts enable row level security;
revoke all on public.pro_event_counts from public, anon, authenticated;
grant all on public.pro_event_counts to service_role;

-- Counts one event (server code only, after it checked the request; Demo
-- households aren't counted).
create function public.record_pro_event(p_event text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_event is null or p_event not in ('offer_view', 'report_view', 'csv_export') then
    raise exception 'invalid_event';
  end if;
  insert into public.pro_event_counts (day, event, count) values (current_date, p_event, 1)
  on conflict (day, event) do update set count = public.pro_event_counts.count + 1;
end;
$$;

-- Aggregate counts for monitoring: no references, ids, secrets or payloads.
-- Funnel and adoption over the last 30 days; adoption counts distinct real
-- Households with Pro that used each paid feature (Demo excluded).
create or replace function public.pro_purchase_metrics()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with pro_households as (
    select e.household_id from public.household_entitlements e
    join public.households h on h.id = e.household_id and not h.is_demo
  )
  select jsonb_build_object(
    'orders', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
               from (select status, count(*) n from public.pro_orders group by status) s),
    'pending_age', (select jsonb_build_object(
        'under_1h', count(*) filter (where checkout_started_at >= now() - interval '1 hour'),
        'under_24h', count(*) filter (where checkout_started_at < now() - interval '1 hour' and checkout_started_at >= now() - interval '24 hours'),
        'over_24h', count(*) filter (where checkout_started_at < now() - interval '24 hours'))
      from public.pro_orders where status in ('pending', 'verified')),
    'open_issues', (select coalesce(jsonb_object_agg(kind, n), '{}'::jsonb)
               from (select kind, count(*) n from public.pro_payment_issues where resolved_at is null group by kind) s),
    'failed_checks', (select count(*) from public.pro_payment_attempts
               where last_check_result is not null and last_check_result <> 'observed' and status in ('pending', 'uncertain')),
    'uncertain_attempts', (select count(*) from public.pro_payment_attempts where status = 'uncertain'),
    'webhook_backlog', (select count(*) from public.pro_webhook_events where processed_at is null),
    'webhook_exhausted', (select count(*) from public.pro_webhook_events
               where outcome like 'exhausted:%' and processed_at >= now() - interval '30 days'),
    'finalized_missing_expense', (select count(*) from public.pro_orders o where o.status = 'finalized'
               and not exists (select 1 from public.expenses e where e.pro_order_id = o.id)),
    'finalized_missing_entitlement', (select count(*) from public.pro_orders o where o.status = 'finalized'
               and not exists (select 1 from public.household_entitlements e where e.purchase_id = o.id)),
    'entitlements_without_order', (select count(*) from public.household_entitlements e where e.source = 'purchase'
               and not exists (select 1 from public.pro_orders o where o.id = e.purchase_id and o.status = 'finalized')),
    'last_30_days', jsonb_build_object(
      'offer_views', (select coalesce(sum(count), 0) from public.pro_event_counts where event = 'offer_view' and day >= current_date - 30),
      'report_views', (select coalesce(sum(count), 0) from public.pro_event_counts where event = 'report_view' and day >= current_date - 30),
      'csv_exports', (select coalesce(sum(count), 0) from public.pro_event_counts where event = 'csv_export' and day >= current_date - 30),
      'checkouts_started', (select count(*) from public.pro_orders where checkout_started_at >= now() - interval '30 days'),
      'verified_upgrades', (select count(*) from public.pro_orders where status = 'finalized' and finalized_at >= now() - interval '30 days')),
    'adoption', jsonb_build_object(
      'pro_households', (select count(*) from pro_households),
      'custom_schedules', (select count(distinct s.household_id) from public.schedules s
          where s.household_id in (select household_id from pro_households)
            and (not s.is_general or s.interval_weeks <> 1 or cardinality(s.weekdays) <> 1
                 or s.weekdays[1] <> extract(isodow from s.starts_on))),
      'skips', (select count(distinct s.household_id) from public.schedule_skips k join public.schedules s on s.id = k.schedule_id
          where s.household_id in (select household_id from pro_households)),
      'pauses', (select count(distinct s.household_id) from public.schedules s
          where s.paused_at is not null and s.household_id in (select household_id from pro_households)),
      'simplified_repayments', (select count(distinct r.household_id) from public.simplified_repayments r
          where r.household_id in (select household_id from pro_households)),
      'custom_goals', (select count(distinct g.household_id) from public.household_goals g
          where (g.target_percent <> 100 or g.reward is not null) and g.household_id in (select household_id from pro_households)),
      'badges', (select count(distinct m.household_id) from public.badges b join public.members m on m.id = b.member_id
          where m.household_id in (select household_id from pro_households))));
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.defer_pro_webhook_event(uuid, text)',
    'public.claim_pro_webhook_events(integer)',
    'public.record_pro_event(text)',
    'public.pro_purchase_metrics()',
    'public.begin_pro_checkout(uuid, uuid, uuid)',
    'public.claim_pro_init(uuid)',
    'public.finalize_pro_order(uuid)',
    'public.claim_pro_checks(uuid, integer)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Spending reports: a whole export in one snapshot; drill-down within a filter
-- ---------------------------------------------------------------------------

-- One expense as the records and the export show it.
create function private.report_record_json(p_expense public.expenses)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_expense.id,
    'spent_on', p_expense.spent_on,
    'created_at', p_expense.created_at,
    'category', p_expense.category,
    'description', p_expense.description,
    'payer_id', p_expense.payer_id,
    'payer_name', (select display_name from public.members where id = p_expense.payer_id),
    'total', p_expense.total_minor,
    'currency', p_expense.currency,
    'disputed', private.expense_disputed(p_expense.id),
    'corrected', p_expense.version > 1,
    'shares', coalesce((
      select jsonb_agg(jsonb_build_object('member_id', s.member_id, 'name', m.display_name, 'amount', s.amount_minor)
        order by s.position, s.member_id)
      from public.expense_shares s
      join public.members m on m.id = s.member_id
      where s.expense_id = p_expense.id), '[]'::jsonb));
$$;

drop function public.spending_records(uuid, date, date, text, uuid, date, timestamptz, uuid, integer);

-- S5-T7's spending_records, plus p_also_member: a Member drill-down inside a
-- report already filtered to a Member (expenses both are part of).
create function public.spending_records(
  p_household uuid,
  p_from date,
  p_to date,
  p_category text default null,
  p_member uuid default null,
  p_after_spent_on date default null,
  p_after_created_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 100,
  p_also_member uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_end date;
  v_rows jsonb;
  v_count integer;
  v_last jsonb;
begin
  perform private.require_pro_reader(p_household);
  v_end := private.report_range_end(p_household, p_from, p_to, p_category, p_member);
  perform private.report_range_end(p_household, p_from, p_to, null, p_also_member);
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'invalid_report_filter';
  end if;
  if (p_after_spent_on is null) <> (p_after_created_at is null) or (p_after_spent_on is null) <> (p_after_id is null) then
    raise exception 'invalid_report_filter';
  end if;

  with page as (
    select e.id, e.spent_on, e.created_at
    from private.report_expenses(p_household, p_from, v_end, p_category, p_member) e
    where (p_after_spent_on is null
        or (e.spent_on, e.created_at, e.id) > (p_after_spent_on, p_after_created_at, p_after_id))
      and (p_also_member is null or e.payer_id = p_also_member
        or exists (select 1 from public.expense_shares s where s.expense_id = e.id and s.member_id = p_also_member))
    order by e.spent_on, e.created_at, e.id
    limit p_limit + 1
  ),
  numbered as (
    select p.id, row_number() over (order by p.spent_on, p.created_at, p.id) as n from page p
  )
  select
    coalesce(jsonb_agg(private.report_record_json(x) order by x.spent_on, x.created_at, x.id) filter (where p.n <= p_limit), '[]'::jsonb),
    count(*)
  into v_rows, v_count
  from numbered p
  join public.expenses x on x.id = p.id;

  if v_count > p_limit then
    v_last := v_rows -> (p_limit - 1);
    return jsonb_build_object('rows', v_rows, 'next', jsonb_build_object(
      'spent_on', v_last -> 'spent_on', 'created_at', v_last -> 'created_at', 'id', v_last -> 'id'));
  end if;
  return jsonb_build_object('rows', v_rows, 'next', null);
end;
$$;

revoke execute on function public.spending_records(uuid, date, date, text, uuid, date, timestamptz, uuid, integer, uuid) from public, anon;
grant execute on function public.spending_records(uuid, date, date, text, uuid, date, timestamptz, uuid, integer, uuid) to authenticated;

-- Every expense a report covers, oldest first, in ONE statement (one
-- snapshot: nothing repeats or goes missing while expenses change):
-- {rows, count}. More than p_max_rows (at most 10,000): too_many_rows.
create function public.spending_export(
  p_household uuid,
  p_from date,
  p_to date,
  p_category text default null,
  p_member uuid default null,
  p_max_rows integer default 10000
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_end date;
  v_count integer;
begin
  perform private.require_pro_reader(p_household);
  v_end := private.report_range_end(p_household, p_from, p_to, p_category, p_member);
  if p_max_rows is null or p_max_rows < 1 or p_max_rows > 10000 then
    raise exception 'invalid_report_filter';
  end if;
  select count(*) into v_count from private.report_expenses(p_household, p_from, v_end, p_category, p_member);
  if v_count > p_max_rows then
    raise exception 'too_many_rows';
  end if;
  return jsonb_build_object('count', v_count, 'rows', (
    select coalesce(jsonb_agg(private.report_record_json(e) order by e.spent_on, e.created_at, e.id), '[]'::jsonb)
    from private.report_expenses(p_household, p_from, v_end, p_category, p_member) e));
end;
$$;

revoke execute on function public.spending_export(uuid, date, date, text, uuid, integer) from public, anon;
grant execute on function public.spending_export(uuid, date, date, text, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Weekly goal: a celebration claimed once; personal rows stay personal
-- ---------------------------------------------------------------------------

-- Claims the week's celebration for the acting Member: true the first time
-- (on any device or tab), false afterwards or if there is none to claim.
create function public.claim_goal_celebration(p_actor uuid, p_week_start date)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_goal uuid;
begin
  v_actor := private.act_as(p_actor);
  insert into public.goal_celebrations_seen (goal_id, household_id, member_id)
  select g.id, g.household_id, v_actor.id
  from public.household_goals g
  where g.household_id = v_actor.household_id and g.week_start = p_week_start and g.celebrated_at is not null
  on conflict do nothing
  returning goal_id into v_goal;
  return v_goal is not null;
end;
$$;

revoke execute on function public.claim_goal_celebration(uuid, date) from public, anon;
grant execute on function public.claim_goal_celebration(uuid, date) to authenticated;

drop policy goal_celebrations_seen_select on public.goal_celebrations_seen;
create policy goal_celebrations_seen_select on public.goal_celebrations_seen
  for select to authenticated using (public.can_act_as(member_id));
drop policy celebration_preferences_select on public.celebration_preferences;
create policy celebration_preferences_select on public.celebration_preferences
  for select to authenticated using (public.can_act_as(member_id));

-- ---------------------------------------------------------------------------
-- Former Members: who is in their pending simplified repayments
-- ---------------------------------------------------------------------------

-- Spec 4's former_household, plus 'names': the payer and recipient of each
-- pending simplified repayment the Former Member is part of (as payer,
-- recipient or a party to one of its legs), so it never reads "Someone paid you".
create or replace function public.former_household(p_household uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me public.members;
  v_household public.households;
  v_counterparties jsonb;
  v_names jsonb;
begin
  select * into v_me from public.members
  where household_id = p_household and account_id = (select auth.uid()) and left_at is not null;
  if not found then
    raise exception 'not_allowed';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'display_name', x.display_name, 'colour', x.colour, 'former', x.left_at is not null)
      order by x.created_at, x.colour), '[]'::jsonb)
  into v_counterparties
  from public.members x
  where x.household_id = p_household and private.pair_open(p_household, v_me.id, x.id);
  if jsonb_array_length(v_counterparties) = 0 then
    raise exception 'not_allowed';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'display_name', x.display_name, 'colour', x.colour, 'former', x.left_at is not null)
      order by x.created_at, x.colour), '[]'::jsonb)
  into v_names
  from public.members x
  where x.household_id = p_household and x.id in (
    select p.id
    from public.simplified_repayments r
    cross join lateral (values (r.payer_id), (r.recipient_id)) as p(id)
    where r.household_id = p_household and r.status = 'pending'
      and (r.payer_id = v_me.id or r.recipient_id = v_me.id or exists (
        select 1 from public.settlements s
        where s.simplified_id = r.id and (s.payer_id = v_me.id or s.recipient_id = v_me.id))));
  select * into v_household from public.households where id = p_household;
  return jsonb_build_object(
    'id', v_household.id, 'name', v_household.name, 'currency', v_household.currency,
    'archived', v_household.archived_at is not null,
    'member', jsonb_build_object('id', v_me.id, 'display_name', v_me.display_name, 'colour', v_me.colour),
    'counterparties', v_counterparties,
    'names', v_names);
end;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
