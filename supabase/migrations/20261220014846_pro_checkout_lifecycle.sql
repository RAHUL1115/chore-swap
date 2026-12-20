-- Spec 5 (#29), S5-T4 (#45): checkout, verification, webhooks and finalization.
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: checkout and finalization").
--
-- The purchase lifecycle after the split is confirmed (#44):
--
--   initiated → pending (checkout begun: one attempt, sent to the gateway once)
--             → verified (a final paid result matching the order's payment id,
--                         price and currency was observed)
--             → finalized (one transaction: entitlement + linked Shared expense
--                          + Activity entry)
--   pending → failed (the gateway said failed or cancelled, or refused the init)
--   pending / verified / failed → review_required (a conflict, or a departure
--             or archive that makes the confirmed split unusable)
--
-- Every gateway-facing write is a service_role-only function, called by the
-- app's server code (lib/payments/admin-db.ts) after the adapter answered:
-- a browser can't forge a provider id, a result or a finalization. The
-- gateway itself is always called outside the Household lock, between these
-- calls. Observations are rechecked here (payment id, amount, currency,
-- reference) whatever the caller decided; finalized orders never regress.
--
-- Decided with Codex (gpt-6.3-astra):
-- * Provider failed/cancelled → order 'failed' (a new purchase may start);
--   'cancelled' stays pre-payment only.
-- * Conflicts are pro_payment_issues rows (authoritative, idempotent). An
--   open issue blocks new purchases (checkout status 'under_review') and the
--   automatic finalization of any other order. A late success never
--   finalizes by itself.
-- * Departure, rejoin or archive before finalization → review_required;
--   the purchaser resolves it with the confirmed snapshot (if still valid) or
--   an explicit revised split among the snapshot's current Members.
--   Conflicts are resolved manually (operator, disposition and note recorded).
-- * Checkout starts only through the server (start_pro_checkout is replaced by
--   begin_pro_checkout), so the app's "new checkout" switch can't be bypassed.
--   An attempt is claimed (init_sent_at) right before the gateway call and is
--   never sent twice; a sent attempt with no recorded answer becomes
--   'uncertain'.
-- * Webhook events keep only their dedupe key, ids and payment hint, never the
--   raw body, and are stored before the route acknowledges them.

-- ---------------------------------------------------------------------------
-- Columns and tables
-- ---------------------------------------------------------------------------

alter table public.pro_orders add column failure_reason text
  check (failure_reason in ('payment_failed', 'payment_cancelled', 'checkout_rejected', 'checkout_not_sent', 'refunded'));

alter table public.pro_payment_attempts
  -- Set under the lock right before the gateway call: never sent twice.
  add column init_sent_at timestamptz,
  add column checkout_url text,
  add column check_count integer not null default 0,
  add column last_checked_at timestamptz,
  add column next_check_at timestamptz,
  add column last_check_result text,
  -- Evidence of a paid observation, kept apart from the order's status.
  add column paid_observed_at timestamptz,
  add column verified_amount_minor bigint,
  add column verified_currency text;

create index pro_payment_attempts_due on public.pro_payment_attempts (next_check_at)
  where status in ('created', 'pending', 'uncertain');

-- Anything that needs a person to look at it. Service role only.
create table public.pro_payment_issues (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  order_id uuid not null,
  attempt_id uuid references public.pro_payment_attempts (id) on delete cascade,
  kind text not null check (kind in (
    -- The purchaser can resolve these with a valid split.
    'household_archived', 'purchaser_left', 'member_left',
    -- Manual only.
    'amount_mismatch', 'currency_mismatch', 'reference_mismatch', 'payment_id_conflict',
    'duplicate_payment', 'late_success', 'already_pro', 'conflicting_payment',
    'unverifiable_attempt', 'verification_exhausted')),
  provider_payment_id text,
  detected_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolution text check (resolution in ('payer_resolved', 'refunded', 'reconciled', 'dismissed')),
  resolved_by text,
  resolution_note text,
  constraint pro_payment_issues_order_fk foreign key (household_id, order_id)
    references public.pro_orders (household_id, id) on delete cascade,
  constraint pro_payment_issues_resolved check ((resolved_at is null) = (resolution is null))
);
create unique index pro_payment_issues_once on public.pro_payment_issues (order_id, kind, coalesce(provider_payment_id, ''))
  where resolved_at is null;
create index pro_payment_issues_open on public.pro_payment_issues (household_id) where resolved_at is null;

-- Authenticated webhook deliveries, stored before acknowledging. No body.
create table public.pro_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'mockgateway' check (provider = 'mockgateway'),
  dedupe_key text not null unique,
  event_id text,
  delivery_id text,
  payment_id_hint text,
  received_at timestamptz not null default now(),
  deliveries integer not null default 1,
  process_attempts integer not null default 0,
  processed_at timestamptz,
  outcome text
);
create index pro_webhook_events_unprocessed on public.pro_webhook_events (received_at) where processed_at is null;

alter table public.pro_payment_issues enable row level security;
alter table public.pro_webhook_events enable row level security;
revoke all on public.pro_payment_issues, public.pro_webhook_events from public, anon, authenticated;
grant all on public.pro_payment_issues, public.pro_webhook_events to service_role;

insert into public.activity_kinds (kind) values
  ('pro_purchase_finalized'), ('pro_purchase_failed'), ('pro_purchase_review')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Issue kinds the purchaser may resolve with a split.
create function private.payer_issue_kind(p_kind text)
returns boolean
language sql
immutable
set search_path = ''
as $$ select p_kind in ('household_archived', 'purchaser_left', 'member_left') $$;

-- Checkout availability, now with 'under_review': an open payment issue
-- blocks any new purchase. demo → archived → already_pro → under_review →
-- not_inr → available.
create or replace function private.pro_checkout_status(p_household uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when h.is_demo then 'demo'
    when h.archived_at is not null then 'archived'
    when exists (select 1 from public.household_entitlements e where e.household_id = h.id) then 'already_pro'
    when exists (select 1 from public.pro_payment_issues i where i.household_id = h.id and i.resolved_at is null) then 'under_review'
    when h.currency <> 'INR' then 'not_inr'
    else 'available'
  end
  from public.households h
  where h.id = p_household;
$$;

-- An order as the app shows it (#44's fields, plus the outcome).
-- review_resolvable: the purchaser can finish it with a split.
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
      and exists (select 1 from public.pro_payment_attempts a where a.order_id = p_order.id and a.paid_observed_at is not null)
      and exists (select 1 from public.pro_payment_issues i where i.order_id = p_order.id and i.resolved_at is null)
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

-- As private.act_as, for server code acting for a verified Account: the
-- Account's own active Member, Household locked, checked again under the lock.
create function private.act_as_account(p_account uuid, p_actor uuid)
returns public.members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members;
begin
  select * into v_member from public.members where id = p_actor;
  if v_member.id is null or p_account is null or v_member.account_id is distinct from p_account or v_member.left_at is not null then
    raise exception 'not_allowed';
  end if;
  perform private.lock_household(v_member.household_id);
  select * into v_member from public.members where id = p_actor;
  if v_member.account_id is distinct from p_account or v_member.left_at is not null then
    raise exception 'not_allowed';
  end if;
  return v_member;
end;
$$;

-- The order (locked through its Household) for a gateway-side write.
create function private.lock_pro_order(p_order uuid)
returns public.pro_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household uuid;
  v_order public.pro_orders;
begin
  select household_id into v_household from public.pro_orders where id = p_order;
  if v_household is null then
    raise exception 'order_not_found';
  end if;
  perform private.lock_household(v_household);
  select * into v_order from public.pro_orders where id = p_order;
  return v_order;
end;
$$;

create function private.pro_failed_activity(p_order public.pro_orders, p_why text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.write_activity(p_order.household_id, null, 'pro_purchase_failed',
    'The simulated checkout for ' || private.pro_order_label(p_order) || ' didn''t go through' || p_why
      || '. Nothing was charged and anyone can start a new purchase',
    p_snapshot => jsonb_build_object('order_id', p_order.id, 'reference', p_order.reference),
    p_actor_account => null);
end;
$$;

-- Records an issue once and puts the order on hold when it can be: a pending
-- or verified order, or a failed one while no other purchase is unresolved.
-- A finalized or cancelled order never changes. Returns the order's status.
create function private.flag_pro_issue(p_order public.pro_orders, p_attempt uuid, p_kind text, p_payment text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text;
begin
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

-- Why a verified order can't be finalized with its confirmed snapshot now,
-- or null. Departure includes leaving and rejoining (membership restarted
-- after the split was agreed).
create function private.pro_finalize_blocker(p_order public.pro_orders)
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
    when exists (select 1 from public.households h where h.id = p_order.household_id and h.archived_at is not null)
      then 'household_archived'
    when exists (
      select 1 from public.members m where m.id = p_order.purchaser_id
        and (m.left_at is not null or private.member_since(m.id) > p_order.agreed_at)
    ) then 'purchaser_left'
    when exists (
      select 1 from public.pro_order_shares s join public.members m on m.id = s.member_id
      where s.order_id = p_order.id and (m.left_at is not null or private.member_since(m.id) > p_order.agreed_at)
    ) then 'member_left'
    when exists (select 1 from public.household_entitlements e where e.household_id = p_order.household_id)
      then 'already_pro'
  end;
$$;

-- The one finalization transaction (caller holds the lock and has checked
-- eligibility): the entitlement, the linked Shared expense (Payer =
-- purchaser, these Shares), the order finalized, one Activity entry. Unique
-- constraints (expenses.pro_order_id, household_entitlements.household_id
-- and .purchase_id) make a second one impossible.
create function private.finalize_pro_purchase(p_order public.pro_orders, p_split text, p_shares jsonb)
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

-- Applies one observation of a payment to its attempt and order (caller
-- holds the lock). Returns the outcome.
create function private.apply_pro_observation(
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
    update public.pro_payment_attempts set provider_payment_id = p_payment_id where id = p_attempt.id;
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

-- The backoff between automatic checks of one attempt.
create function private.pro_check_delay(p_checks integer)
returns interval
language sql
immutable
set search_path = ''
as $$
  select case
    when p_checks <= 0 then interval '1 minute'
    when p_checks = 1 then interval '2 minutes'
    when p_checks = 2 then interval '5 minutes'
    when p_checks = 3 then interval '10 minutes'
    when p_checks = 4 then interval '30 minutes'
    when p_checks = 5 then interval '1 hour'
    when p_checks = 6 then interval '2 hours'
    when p_checks = 7 then interval '6 hours'
    else interval '12 hours'
  end;
$$;

-- ---------------------------------------------------------------------------
-- Server calls (service_role only)
-- ---------------------------------------------------------------------------

drop function public.start_pro_checkout(uuid, uuid);

-- Starts (or resumes) checkout for the purchaser, acting for the verified
-- Account p_account. Rechecks the Household, roster and expiry under the lock
-- like #44's start_pro_checkout, then creates the order's one attempt.
-- Returns:
--   {status: 'started' | <order status>, order, attempt: {id, attempt_no, status, idempotency_key,
--     reference, amount, currency, sent, checkout_url}}
--   {status: 'roster_changed', preview} | {status: 'household_archived' | 'already_pro' | 'under_review' |
--     'not_inr' | 'expired' | 'cancelled'}
-- Codes: not_allowed, order_not_found, not_purchaser.
create function public.begin_pro_checkout(p_account uuid, p_actor uuid, p_order uuid)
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

-- Claims an attempt for its one gateway init, right before the call.
-- {send: true, idempotency_key, reference, amount, currency} the first time
-- for a pending order; {send: false, status} afterwards (never resend).
create function public.claim_pro_init(p_attempt uuid)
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
  update public.pro_payment_attempts set init_sent_at = now(), next_check_at = now() + interval '2 minutes'
  where id = p_attempt;
  return jsonb_build_object('send', true, 'idempotency_key', v_attempt.idempotency_key, 'reference', v_order.reference,
    'amount', v_order.amount_minor, 'currency', v_order.currency);
end;
$$;

-- Records the gateway's answer to the init (once; repeats change nothing).
-- p_kind: created | rejected | uncertain. Returns {status (the attempt's), checkout_url}.
create function public.record_pro_init(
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
  if v_attempt.init_sent_at is null or v_attempt.status <> 'created' then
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
    update public.pro_payment_attempts
    set status = 'pending', provider_payment_id = v_payment, checkout_url = p_checkout_url, next_check_at = now() + interval '1 minute'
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
    update public.pro_payment_attempts
    set status = 'uncertain', provider_payment_id = v_payment, failure_reason = left(coalesce(p_reason, 'unknown'), 64),
        next_check_at = now() + interval '1 minute'
    where id = p_attempt;
    return jsonb_build_object('status', 'uncertain', 'checkout_url', null);
  end if;
end;
$$;

-- Records one verified observation of a payment (from verify, never from a
-- webhook payload). With p_attempt, for that attempt; otherwise found by
-- payment id, or by an unambiguous order reference for an attempt whose init
-- gave no payment id. Returns {status: verified | pending | failed |
-- review_required | finalized | ignored | unmatched, order_id}.
-- p_status: pending | authorized | paid | failed | cancelled | unknown.
create function public.record_pro_observation(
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
      select a.* into v_attempt from public.pro_payment_attempts a join public.pro_orders o on o.id = a.order_id
      where o.reference = p_reference and a.provider_payment_id is null and a.init_sent_at is not null
        and a.status in ('created', 'uncertain');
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

-- Notes a check that observed nothing (not_found, unavailable, invalid_response).
create function public.note_pro_check(p_attempt uuid, p_result text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.pro_payment_attempts set last_check_result = left(p_result, 64), last_checked_at = now()
  where id = p_attempt;
$$;

-- Finalizes a verified order: with its confirmed snapshot if everyone in it is
-- still a Member and nothing conflicts, otherwise review_required. Idempotent.
-- Returns {status, reason}.
create function public.finalize_pro_order(p_order uuid)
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
  if not exists (select 1 from public.pro_payment_attempts where order_id = v_order.id and status = 'paid') then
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

-- Escalations by age, then a claim of attempts to verify now (skip-locked, so
-- overlapping runs don't share work). p_household: a user's refresh of one
-- Household (checks attempts not checked in the last 5 seconds); null: the
-- scheduled reconcile (attempts whose backoff is due). Returns
-- {checks: [{attempt_id, payment_id}], finalize: [order_id]}.
create function public.claim_pro_checks(p_household uuid default null, p_limit integer default 20)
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
            and (a.check_count >= 12 or coalesce(a.init_sent_at, a.created_at) < now() - interval '48 hours')))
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
      elsif v_attempt.check_count >= 12 or coalesce(v_attempt.init_sent_at, v_attempt.created_at) < now() - interval '48 hours' then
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
    update public.pro_payment_attempts
    set check_count = check_count + 1, last_checked_at = now(), next_check_at = now() + private.pro_check_delay(check_count)
    where id = v_row.id;
    v_checks := v_checks || jsonb_build_object('attempt_id', v_row.id, 'payment_id', v_row.provider_payment_id);
  end loop;

  return jsonb_build_object('checks', v_checks, 'finalize', (
    select coalesce(jsonb_agg(o.id), '[]'::jsonb) from public.pro_orders o
    where o.status = 'verified' and (p_household is null or o.household_id = p_household)));
end;
$$;

-- Stores an authenticated webhook delivery before it is acknowledged.
-- Returns {id, duplicate, processed}.
create function public.record_pro_webhook_event(p_dedupe_key text, p_event_id text, p_delivery_id text, p_payment_id_hint text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_new boolean;
  v_event public.pro_webhook_events;
begin
  if p_dedupe_key is null or btrim(p_dedupe_key) = '' or char_length(p_dedupe_key) > 200 then
    raise exception 'invalid_event';
  end if;
  insert into public.pro_webhook_events (dedupe_key, event_id, delivery_id, payment_id_hint)
  values (p_dedupe_key, left(p_event_id, 200), left(p_delivery_id, 200), left(p_payment_id_hint, 200))
  on conflict (dedupe_key) do update set deliveries = public.pro_webhook_events.deliveries + 1
  returning id, (xmax = 0) into v_id, v_new;
  select * into v_event from public.pro_webhook_events where id = v_id;
  return jsonb_build_object('id', v_event.id, 'duplicate', not v_new, 'processed', v_event.processed_at is not null);
end;
$$;

create function public.finish_pro_webhook_event(p_event uuid, p_outcome text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.pro_webhook_events set processed_at = now(), outcome = left(p_outcome, 64) where id = p_event;
$$;

-- Unprocessed events older than a minute (the route may have crashed after
-- storing one), at most 10 tries each. Returns [{id, payment_id_hint}].
create function public.claim_pro_webhook_events(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows jsonb := '[]'::jsonb;
  v_row record;
begin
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

-- Manual resolution of an issue by an operator, after out-of-band handling.
-- 'reconciled' with p_finalize: the payment is good; once no issue is left
-- the order is verified again and finalized (if eligible). 'refunded': the
-- payment was returned outside the app; once no issue is left an unfinalized
-- order fails (a new purchase may start). 'dismissed': a false alarm.
-- Never touches a finalized order's status.
create function public.resolve_pro_issue(p_issue uuid, p_operator text, p_resolution text, p_note text, p_finalize boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_issue public.pro_payment_issues;
  v_order public.pro_orders;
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

  if v_order.status = 'review_required'
     and not exists (select 1 from public.pro_payment_issues where order_id = v_order.id and resolved_at is null) then
    if p_resolution = 'refunded' then
      update public.pro_orders set status = 'failed', failure_reason = 'refunded', resolved_at = now() where id = v_order.id;
    elsif p_finalize and exists (select 1 from public.pro_payment_attempts where order_id = v_order.id and paid_observed_at is not null) then
      update public.pro_payment_attempts set status = 'paid'
      where order_id = v_order.id and paid_observed_at is not null and status = 'review_required';
      update public.pro_orders set status = 'verified', review_reason = null where id = v_order.id;
      return public.finalize_pro_order(v_order.id);
    end if;
  end if;
  select * into v_order from public.pro_orders where id = v_order.id;
  return jsonb_build_object('status', v_order.status, 'reason', v_order.review_reason);
end;
$$;

-- Aggregate counts for monitoring: no references, ids, secrets or payloads.
create function public.pro_purchase_metrics()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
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
    'finalized_missing_expense', (select count(*) from public.pro_orders o where o.status = 'finalized'
               and not exists (select 1 from public.expenses e where e.pro_order_id = o.id)),
    'finalized_missing_entitlement', (select count(*) from public.pro_orders o where o.status = 'finalized'
               and not exists (select 1 from public.household_entitlements e where e.purchase_id = o.id)),
    'entitlements_without_order', (select count(*) from public.household_entitlements e where e.source = 'purchase'
               and not exists (select 1 from public.pro_orders o where o.id = e.purchase_id and o.status = 'finalized')));
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.begin_pro_checkout(uuid, uuid, uuid)',
    'public.claim_pro_init(uuid)',
    'public.record_pro_init(uuid, text, text, text, text)',
    'public.record_pro_observation(uuid, text, text, text, bigint, text, text)',
    'public.note_pro_check(uuid, text)',
    'public.finalize_pro_order(uuid)',
    'public.claim_pro_checks(uuid, integer)',
    'public.record_pro_webhook_event(text, text, text, text)',
    'public.finish_pro_webhook_event(uuid, text)',
    'public.claim_pro_webhook_events(integer)',
    'public.resolve_pro_issue(uuid, text, text, text, boolean)',
    'public.pro_purchase_metrics()'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- The purchaser's review (authenticated)
-- ---------------------------------------------------------------------------

-- The purchaser finishes an order held for a departure, rejoin or archive:
-- the payment was verified, and they confirm who shares it now. p_split null:
-- keep the confirmed snapshot (everyone in it must still be a Member).
-- Otherwise a revised split among the snapshot's Members who are still
-- Members since before the split was agreed (the purchaser always may be
-- included): nobody who joined later, and nobody who left, owes anything.
-- Returns {status: 'finalized'}. Codes: order_not_found, not_purchaser,
-- not_in_review, needs_manual_review, household_archived, invalid_split,
-- invalid_participant, invalid_share, shares_mismatch.
create function public.resolve_pro_review(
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
  if not exists (select 1 from public.pro_payment_attempts where order_id = v_order.id and paid_observed_at is not null)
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
  where order_id = v_order.id and paid_observed_at is not null and status = 'review_required';
  update public.pro_orders set status = 'verified' where id = v_order.id returning * into v_order;
  perform private.finalize_pro_purchase(v_order, v_split, v_shares);
  return jsonb_build_object('status', 'finalized');
end;
$$;

revoke execute on function public.resolve_pro_review(uuid, uuid, text, uuid[], bigint[]) from public, anon;
grant execute on function public.resolve_pro_review(uuid, uuid, text, uuid[], bigint[]) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
