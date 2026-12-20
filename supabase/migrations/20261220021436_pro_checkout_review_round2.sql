-- Spec 5 (#29), S5-T4 (#45): second review round for the checkout lifecycle.
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: checkout and finalization").
--
-- * An issue already resolved for a given payment is never raised again for
--   that payment (a replayed refunded or dismissed result stays handled).
-- * A refund marks an attempt refunded only when the issue is about that
--   attempt's own payment (a refunded conflicting payment leaves the order's
--   legitimate payment alone). Earlier refunds are backfilled.
-- * Closing the last issue looks at all of the order's resolutions, not just
--   the last one; a failed order with a reconciled late success is finalized
--   when no other purchase is unresolved (otherwise the operator must settle
--   that one first: other_purchase_unresolved).
-- * Dismissing unverifiable_attempt fails the order only while the attempt
--   still has no payment id; otherwise checking resumes.
-- * record_pro_init flags a different payment id in an 'uncertain' answer too.


update public.pro_payment_attempts a set refunded_at = o.resolved_at
from public.pro_orders o
where o.id = a.order_id and o.failure_reason = 'refunded' and a.paid_observed_at is not null and a.refunded_at is null;


create or replace function private.flag_pro_issue(p_order public.pro_orders, p_attempt uuid, p_kind text, p_payment text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text;
begin
  -- Already handled for this very payment (refunded, reconciled, dismissed).
  if p_payment is not null and exists (
    select 1 from public.pro_payment_issues
    where order_id = p_order.id and kind = p_kind and provider_payment_id = p_payment and resolved_at is not null
  ) then
    return p_order.status;
  end if;
  insert into public.pro_payment_issues (household_id, order_id, attempt_id, kind, provider_payment_id)
  values (p_order.household_id, p_order.id, p_attempt, p_kind, p_payment)
  on conflict do nothing;

  if p_order.status in ('pending', 'verified')
     or (p_order.status = 'failed' and not exists (
       select 1 from public.pro_orders o
       where o.household_id = p_order.household_id and o.id <> p_order.id
         and o.status in ('initiated', 'pending', 'verified', 'review_required'))) then
    update public.pro_orders set status = 'review_required', review_reason = coalesce(review_reason, p_kind), resolved_at = null
    where id = p_order.id;
    v_reason := case p_kind
      when 'household_archived' then ': the Household was archived before the payment was confirmed'
      when 'purchaser_left' then ': the Member paying left before the payment was confirmed'
      when 'member_left' then ': a Member in the split left before the payment was confirmed'
      else ': something about the payment didn''t match'
    end;
    perform private.write_activity(p_order.household_id, null, 'pro_purchase_review',
      'The purchase of ' || private.pro_order_label(p_order) || ' is on hold for review' || v_reason
        || '. Nobody can start another purchase until it is resolved',
      p_snapshot => jsonb_build_object('order_id', p_order.id, 'reason', p_kind), p_actor_account => null);
    return 'review_required';
  end if;
  return p_order.status;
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
    if p_kind in ('created', 'uncertain') and v_payment is not null then
      if v_attempt.provider_payment_id is null and not private.link_pro_payment(p_attempt, v_payment) then
        perform private.flag_pro_issue(v_order, p_attempt, 'payment_id_conflict', v_payment);
      elsif v_attempt.provider_payment_id is not null and v_attempt.provider_payment_id <> v_payment then
        perform private.flag_pro_issue(v_order, p_attempt, 'payment_id_conflict', v_payment);
      elsif p_kind = 'created' and p_checkout_url ~ '^https://' then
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

create or replace function public.resolve_pro_issue(p_issue uuid, p_operator text, p_resolution text, p_note text)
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
  if v_issue.resolved_at is null and v_order.status = 'failed' and p_resolution <> 'refunded'
     and not exists (
       select 1 from public.pro_payment_issues
       where order_id = v_order.id and resolved_at is null and id <> p_issue)
     and exists (
       select 1 from public.pro_orders o
       where o.household_id = v_order.household_id and o.id <> v_order.id
         and o.status in ('initiated', 'pending', 'verified', 'review_required')) then
    raise exception 'other_purchase_unresolved';
  end if;
  update public.pro_payment_issues
  set resolved_at = now(), resolution = p_resolution, resolved_by = left(p_operator, 100), resolution_note = left(p_note, 500)
  where id = p_issue and resolved_at is null;
  if not found then
    return jsonb_build_object('status', v_order.status, 'reason', v_order.review_reason);
  end if;

  if p_resolution = 'refunded' then
    -- The payment named by the issue (or the order's paid ones) was returned.
    -- Only the payment the issue is about: a refunded conflicting payment
    -- isn't the order's own.
    update public.pro_payment_attempts set refunded_at = coalesce(refunded_at, now())
    where order_id = v_order.id
      and (v_issue.provider_payment_id is null or provider_payment_id = v_issue.provider_payment_id)
      and (id = v_issue.attempt_id or (v_issue.attempt_id is null and paid_observed_at is not null));
  end if;

  if v_order.status in ('review_required', 'failed')
     and not exists (select 1 from public.pro_payment_issues where order_id = v_order.id and resolved_at is null)
     and not exists (
       select 1 from public.pro_orders o
       where o.household_id = v_order.household_id and o.id <> v_order.id
         and o.status in ('initiated', 'pending', 'verified', 'review_required')) then
    v_failed := v_order.failure_reason is not null;
    if exists (select 1 from public.pro_payment_attempts where order_id = v_order.id and refunded_at is not null)
       and not private.pro_paid_evidence(v_order.id) then
      update public.pro_orders set status = 'failed', failure_reason = 'refunded', resolved_at = now() where id = v_order.id;
    elsif private.pro_paid_evidence(v_order.id) and not (v_failed and exists (
      select 1 from public.pro_payment_issues
      where order_id = v_order.id and kind = 'late_success' and resolution = 'dismissed')) then
      update public.pro_payment_attempts set status = 'paid'
      where order_id = v_order.id and paid_observed_at is not null and refunded_at is null and status = 'review_required';
      update public.pro_orders set status = 'verified', review_reason = null, failure_reason = null where id = v_order.id;
      return public.finalize_pro_order(v_order.id);
    elsif v_failed then
      update public.pro_orders set status = 'failed', review_reason = null, resolved_at = coalesce(resolved_at, now())
      where id = v_order.id;
    elsif v_issue.kind = 'unverifiable_attempt' and not exists (
      select 1 from public.pro_payment_attempts
      where order_id = v_order.id and status in ('created', 'pending', 'uncertain') and provider_payment_id is not null) then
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

revoke execute on all functions in schema private from public, anon, authenticated;
