-- Spec 5 (#29), S5-T4 (#45): review fixes for 20261220014846_pro_checkout_lifecycle.sql.
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: checkout and finalization").
--
-- * A refund is remembered on the attempt (refunded_at): no path finalizes a
--   refunded payment, and replaying its old paid result reopens nothing.
-- * A paid result for another payment with the order's reference is flagged
--   (payment_id_conflict), never dropped as unmatched.
-- * record_pro_init merges the checkout URL when an early webhook already
--   linked the same payment; a different id is flagged.
-- * A provider payment id taken concurrently (unique index) is flagged as a
--   conflict instead of failing the call.
-- * Members' refreshes don't count toward the automatic verification budget;
--   the budget's clock (verify_window_from) restarts when an operator
--   dismisses verification_exhausted.
-- * resolve_pro_issue: a replay changes nothing; closing the last issue always
--   leaves a valid state (refunded → failed; paid evidence → finalize unless
--   the order had failed and the alarm was dismissed; an unverifiable attempt
--   dismissed → failed; otherwise checking resumes). p_finalize is gone.
-- * resolve_pro_review needs an open purchaser-resolvable issue on the order.


alter table public.pro_payment_attempts
  add column refunded_at timestamptz,
  add column verify_window_from timestamptz;

-- Paid evidence that still counts.
create function private.pro_paid_evidence(p_order uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.pro_payment_attempts
    where order_id = p_order and paid_observed_at is not null and refunded_at is null);
$$;

-- Links a payment id to an attempt; false if another attempt already has it
-- (checked by the unique index, so concurrent Households can't both take it).
create function private.link_pro_payment(p_attempt uuid, p_payment text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.pro_payment_attempts set provider_payment_id = p_payment
  where id = p_attempt and provider_payment_id is null;
  return true;
exception when unique_violation then
  return false;
end;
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
      and exists (select 1 from public.pro_payment_issues i where i.order_id = p_order.id and i.resolved_at is null and private.payer_issue_kind(i.kind))
      and not exists (
        select 1 from public.pro_payment_issues i
        where i.household_id = p_order.household_id and i.resolved_at is null
          and (i.order_id <> p_order.id or not private.payer_issue_kind(i.kind))),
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
                      when status = 'review_required' then 'review_required' else 'paid' end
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

create or replace function public.record_pro_init(
  p_attempt uuid,
  p_kind text,
  p_reason text default null,
  p_payment_id text default null,
  p_checkout_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.pro_payment_attempts;
  v_order public.pro_orders;
  v_payment text := nullif(btrim(coalesce(p_payment_id, '')), '');
begin
  if p_kind is null or p_kind not in ('created', 'rejected', 'uncertain') then
    raise exception 'invalid_result';
  end if;
  select * into v_attempt from public.pro_payment_attempts where id = p_attempt;
  if v_attempt.id is null then
    raise exception 'attempt_not_found';
  end if;
  v_order := private.lock_pro_order(v_attempt.order_id);
  select * into v_attempt from public.pro_payment_attempts where id = p_attempt;
  if v_attempt.init_sent_at is null then
    return jsonb_build_object('status', v_attempt.status, 'checkout_url', null);
  end if;
  if v_attempt.status <> 'created' then
    -- Already moved on (e.g. an early webhook linked the payment by reference):
    -- keep the more advanced state, but don't lose the checkout page.
    if p_kind = 'created' and v_payment is not null and p_checkout_url ~ '^https://' then
      if v_attempt.provider_payment_id is null and not private.link_pro_payment(p_attempt, v_payment) then
        perform private.flag_pro_issue(v_order, p_attempt, 'payment_id_conflict', v_payment);
      elsif v_attempt.provider_payment_id is not null and v_attempt.provider_payment_id <> v_payment then
        perform private.flag_pro_issue(v_order, p_attempt, 'payment_id_conflict', v_payment);
      else
        update public.pro_payment_attempts set checkout_url = coalesce(checkout_url, p_checkout_url) where id = p_attempt
        returning * into v_attempt;
      end if;
    end if;
    return jsonb_build_object('status', v_attempt.status,
      'checkout_url', case when v_attempt.status = 'pending' then v_attempt.checkout_url end);
  end if;

  if v_payment is not null and exists (
    select 1 from public.pro_payment_attempts where provider = 'mockgateway' and provider_payment_id = v_payment and id <> p_attempt
  ) then
    update public.pro_payment_attempts set status = 'uncertain', failure_reason = 'payment_id_conflict' where id = p_attempt;
    perform private.flag_pro_issue(v_order, p_attempt, 'payment_id_conflict', v_payment);
    return jsonb_build_object('status', 'uncertain', 'checkout_url', null);
  end if;

  if p_kind = 'created' then
    if v_payment is null or p_checkout_url is null or p_checkout_url !~ '^https://' then
      raise exception 'invalid_result';
    end if;
    if not private.link_pro_payment(p_attempt, v_payment) then
      update public.pro_payment_attempts set status = 'uncertain', failure_reason = 'payment_id_conflict' where id = p_attempt;
      perform private.flag_pro_issue(v_order, p_attempt, 'payment_id_conflict', v_payment);
      return jsonb_build_object('status', 'uncertain', 'checkout_url', null);
    end if;
    update public.pro_payment_attempts
    set status = 'pending', checkout_url = p_checkout_url, next_check_at = now() + interval '1 minute',
        verify_window_from = coalesce(verify_window_from, now())
    where id = p_attempt;
    return jsonb_build_object('status', 'pending', 'checkout_url', p_checkout_url);
  elsif p_kind = 'rejected' then
    update public.pro_payment_attempts
    set status = 'failed', failure_reason = left('rejected:' || coalesce(p_reason, 'unknown'), 64), completed_at = now()
    where id = p_attempt;
    if v_order.status = 'pending' then
      update public.pro_orders set status = 'failed', failure_reason = 'checkout_rejected', resolved_at = now()
      where id = v_order.id returning * into v_order;
      perform private.pro_failed_activity(v_order, ': the payment service refused to start it');
    end if;
    return jsonb_build_object('status', 'failed', 'checkout_url', null);
  else
    if v_payment is not null and not private.link_pro_payment(p_attempt, v_payment) then
      perform private.flag_pro_issue(v_order, p_attempt, 'payment_id_conflict', v_payment);
    end if;
    update public.pro_payment_attempts
    set status = 'uncertain', failure_reason = left(coalesce(p_reason, 'unknown'), 64),
        next_check_at = now() + interval '1 minute', verify_window_from = coalesce(verify_window_from, now())
    where id = p_attempt;
    return jsonb_build_object('status', 'uncertain', 'checkout_url', null);
  end if;
end;
$$;

create or replace function public.record_pro_observation(
  p_attempt uuid,
  p_payment_id text,
  p_status text,
  p_provider_status text,
  p_amount bigint,
  p_currency text,
  p_reference text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.pro_payment_attempts;
  v_order public.pro_orders;
  v_result text;
begin
  if p_payment_id is null or btrim(p_payment_id) = ''
     or p_status is null or p_status not in ('pending', 'authorized', 'paid', 'failed', 'cancelled', 'unknown') then
    raise exception 'invalid_result';
  end if;
  if p_attempt is not null then
    select * into v_attempt from public.pro_payment_attempts where id = p_attempt;
  else
    select * into v_attempt from public.pro_payment_attempts where provider = 'mockgateway' and provider_payment_id = p_payment_id;
    if v_attempt.id is null and p_reference is not null then
      -- The order the gateway says this payment is for: its attempt links an
      -- unlinked payment, or flags a different one (never dropped).
      select a.* into v_attempt from public.pro_payment_attempts a join public.pro_orders o on o.id = a.order_id
      where o.reference = p_reference and a.init_sent_at is not null
      order by a.attempt_no desc limit 1;
    end if;
  end if;
  if v_attempt.id is null then
    return jsonb_build_object('status', 'unmatched', 'order_id', null);
  end if;

  v_order := private.lock_pro_order(v_attempt.order_id);
  select * into v_attempt from public.pro_payment_attempts where id = v_attempt.id;
  v_result := private.apply_pro_observation(v_attempt, btrim(p_payment_id), p_status, coalesce(p_provider_status, p_status),
    p_amount, p_currency, p_reference);
  return jsonb_build_object('status', v_result, 'order_id', v_order.id);
end;
$$;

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
    return jsonb_build_object('status', v_order.status, 'reason', null);
  end if;
  v_blocker := private.pro_finalize_blocker(v_order);
  if v_blocker is not null then
    return jsonb_build_object('status', private.flag_pro_issue(v_order, null, v_blocker), 'reason', v_blocker);
  end if;
  perform private.finalize_pro_purchase(v_order, v_order.split, (
    select jsonb_agg(jsonb_build_object('member_id', s.member_id, 'amount', s.amount_minor) order by s.position)
    from public.pro_order_shares s where s.order_id = v_order.id));
  return jsonb_build_object('status', 'finalized', 'reason', null);
end;
$$;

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
      update public.pro_payment_attempts set status = 'failed', failure_reason = 'not_sent', completed_at = now() where id = v_attempt.id;
      update public.pro_orders set status = 'failed', failure_reason = 'checkout_not_sent', resolved_at = now()
      where id = v_order.id returning * into v_order;
      perform private.pro_failed_activity(v_order, ': checkout never opened');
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
     or exists (select 1 from public.household_entitlements where household_id = v_order.household_id) then
    raise exception 'needs_manual_review';
  end if;
  if exists (select 1 from public.households where id = v_order.household_id and archived_at is not null) then
    raise exception 'household_archived';
  end if;

  if p_split is null then
    v_split := v_order.split;
    select jsonb_agg(jsonb_build_object('member_id', s.member_id, 'amount', s.amount_minor) order by s.position)
    into v_shares from public.pro_order_shares s where s.order_id = v_order.id;
  else
    v_split := p_split;
    v_shares := private.build_shares(v_order.household_id, v_order.amount_minor, p_split, p_participants, p_amounts);
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_shares) x
    join public.members m on m.id = (x->>'member_id')::uuid
    where m.left_at is not null
      or (m.id <> v_order.purchaser_id and (
            private.member_since(m.id) > v_order.agreed_at
            or not exists (select 1 from public.pro_order_shares s where s.order_id = v_order.id and s.member_id = m.id)))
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

drop function public.resolve_pro_issue(uuid, text, text, text, boolean);

-- Manual resolution of an issue by an operator, after out-of-band handling:
-- 'refunded' (the payment was returned outside the app), 'reconciled' (the
-- payment is good) or 'dismissed' (the alarm wasn't real). A replay of a
-- resolved issue changes nothing. Once the order has no open issue left:
--   a refund → failed ('refunded');
--   paid evidence → verified and finalized (if still eligible), except a
--     failed order whose late-success alarm was dismissed, which stays failed;
--   an unverifiable attempt closed without a payment → failed;
--   otherwise → pending, and checking starts over.
-- Never touches a finalized order's status.
create function public.resolve_pro_issue(p_issue uuid, p_operator text, p_resolution text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_issue public.pro_payment_issues;
  v_order public.pro_orders;
  v_failed boolean;
begin
  if p_resolution is null or p_resolution not in ('refunded', 'reconciled', 'dismissed')
     or coalesce(btrim(p_operator), '') = '' or coalesce(btrim(p_note), '') = '' then
    raise exception 'invalid_resolution';
  end if;
  select * into v_issue from public.pro_payment_issues where id = p_issue;
  if v_issue.id is null then
    raise exception 'issue_not_found';
  end if;
  v_order := private.lock_pro_order(v_issue.order_id);
  update public.pro_payment_issues
  set resolved_at = now(), resolution = p_resolution, resolved_by = left(p_operator, 100), resolution_note = left(p_note, 500)
  where id = p_issue and resolved_at is null;
  if not found then
    return jsonb_build_object('status', v_order.status, 'reason', v_order.review_reason);
  end if;

  if p_resolution = 'refunded' then
    -- The payment named by the issue (or the order's paid ones) was returned.
    update public.pro_payment_attempts set refunded_at = coalesce(refunded_at, now())
    where order_id = v_order.id
      and (id = v_issue.attempt_id or (v_issue.attempt_id is null and paid_observed_at is not null));
  end if;

  if v_order.status = 'review_required'
     and not exists (select 1 from public.pro_payment_issues where order_id = v_order.id and resolved_at is null) then
    v_failed := v_order.failure_reason is not null;
    if exists (select 1 from public.pro_payment_attempts where order_id = v_order.id and refunded_at is not null)
       and not private.pro_paid_evidence(v_order.id) then
      update public.pro_orders set status = 'failed', failure_reason = 'refunded', resolved_at = now() where id = v_order.id;
    elsif private.pro_paid_evidence(v_order.id) and not (v_failed and p_resolution = 'dismissed') then
      update public.pro_payment_attempts set status = 'paid'
      where order_id = v_order.id and paid_observed_at is not null and refunded_at is null and status = 'review_required';
      update public.pro_orders set status = 'verified', review_reason = null, failure_reason = null where id = v_order.id;
      return public.finalize_pro_order(v_order.id);
    elsif v_failed then
      update public.pro_orders set status = 'failed', review_reason = null, resolved_at = now() where id = v_order.id;
    elsif v_issue.kind = 'unverifiable_attempt' then
      update public.pro_payment_attempts set status = 'failed', failure_reason = 'no_payment', completed_at = now()
      where order_id = v_order.id and status in ('created', 'pending', 'uncertain');
      update public.pro_orders set status = 'failed', failure_reason = 'payment_failed', review_reason = null, resolved_at = now()
      where id = v_order.id;
    else
      update public.pro_payment_attempts
      set status = case when status = 'review_required' then 'pending' else status end,
          check_count = 0, verify_window_from = now(), next_check_at = now()
      where order_id = v_order.id and status in ('created', 'pending', 'uncertain', 'review_required') and refunded_at is null;
      update public.pro_orders set status = 'pending', review_reason = null where id = v_order.id;
    end if;
  end if;
  select * into v_order from public.pro_orders where id = v_order.id;
  return jsonb_build_object('status', v_order.status, 'reason', v_order.review_reason);
end;
$$;

revoke execute on function public.resolve_pro_issue(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.resolve_pro_issue(uuid, text, text, text) to service_role;

revoke execute on all functions in schema private from public, anon, authenticated;
