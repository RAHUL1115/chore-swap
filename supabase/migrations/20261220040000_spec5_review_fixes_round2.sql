-- Spec 5 review fixes, round 2 (Codex re-review of 20261220032650).
-- * A payment whose mismatches were all handled already is ignored when seen
--   again, never verified by itself (a dismissed ₹1 payment can't grant Pro).
-- * Only snapshot Members (and the purchaser) may be given a Share in the
--   purchaser's review: membership dates alone aren't enough.
-- * A claimed webhook event is leased for two minutes, so overlapping
--   reconciles don't burn its tries while one is still verifying.
-- * The 30-day monitoring counts all cover the same 30 calendar days (UTC).

create or replace function private.pro_share_eligible(p_order public.pro_orders, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.id = p_member and m.household_id = p_order.household_id and m.left_at is null
      and (m.id = p_order.purchaser_id
           or (private.member_since(m.id) <= p_order.agreed_at
               and exists (select 1 from public.pro_order_shares s where s.order_id = p_order.id and s.member_id = m.id))));
$$;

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
  v_found boolean;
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
  v_found := cardinality(v_kinds) > 0;
  select coalesce(array_agg(k), '{}') into v_kinds
  from unnest(v_kinds) k
  where not exists (
    select 1 from public.pro_payment_issues i
    where i.order_id = v_order.id and i.kind = k and i.provider_payment_id = p_payment_id and i.resolved_at is not null);
  if cardinality(v_kinds) = 0 and v_found then
    -- Every mismatch was handled already: the operator decided, and this
    -- payment still doesn't match, so it never verifies by itself.
    return 'ignored';
  end if;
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

alter table public.pro_webhook_events add column retry_after timestamptz;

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
  where processed_at is null and process_attempts >= 10 and coalesce(retry_after, received_at) <= now();

  for v_row in
    select id, payment_id_hint from public.pro_webhook_events
    where processed_at is null and process_attempts < 10
      and coalesce(retry_after, received_at + interval '1 minute') <= now()
    order by received_at
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update skip locked
  loop
    update public.pro_webhook_events
    set process_attempts = process_attempts + 1, retry_after = now() + interval '2 minutes'
    where id = v_row.id;
    v_rows := v_rows || jsonb_build_object('id', v_row.id, 'payment_id_hint', v_row.payment_id_hint);
  end loop;
  return v_rows;
end;
$$;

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
      'offer_views', (select coalesce(sum(count), 0) from public.pro_event_counts where event = 'offer_view' and day > current_date - 30),
      'report_views', (select coalesce(sum(count), 0) from public.pro_event_counts where event = 'report_view' and day > current_date - 30),
      'csv_exports', (select coalesce(sum(count), 0) from public.pro_event_counts where event = 'csv_export' and day > current_date - 30),
      'checkouts_started', (select count(*) from public.pro_orders where checkout_started_at >= (current_date - 29)::timestamptz),
      'verified_upgrades', (select count(*) from public.pro_orders where status = 'finalized' and finalized_at >= (current_date - 29)::timestamptz)),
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
