-- Spec 5 (#29), S5-T3 (#44): Household Pro purchase orders and the split preview.
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: purchase orders").
--
-- Any current Member of an active real INR Household may buy Household Pro
-- (₹300, 30000 paise). They become the Payer of one Shared expense that the
-- checkout ticket (S5-T4, #45) records once a payment is verified. Before
-- that, this file:
--
-- - previews the split: every current Member, the Payer included, equal by
--   default with #28's rounding (remainder one paisa at a time to the first in
--   joining order), against a roster version;
-- - confirms an order (public.pro_orders, status 'initiated'): a stable
--   reference, the purchasing Member, the INR price, the roster version, the
--   confirmed Share snapshot (public.pro_order_shares, immutable) and the
--   Household's agreement. One unresolved order per Household; confirming
--   again returns it. A changed roster returns a fresh preview instead;
-- - starts checkout (public.start_pro_checkout): rechecks the roster and the
--   Household under the lock, then binds the snapshot by creating one payment
--   attempt (public.pro_payment_attempts) and moving the order to 'pending'.
--   No gateway is called here: S5-T4 calls it outside the lock with the
--   attempt's idempotency key, records provider ids and finalizes.
--
-- Decided with Codex (gpt-6.3-astra): an 'initiated' order (no payment yet)
-- expires 24 hours after confirmation; its purchaser may cancel or supersede
-- it; anyone's confirmation replaces it once stale (roster changed) or
-- expired; nothing clears a 'pending' one here. Stale orders are resolved
-- lazily under the lock by the next write, never by triggers. The roster
-- version covers rejoining (membership incarnation) and joining order.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.pro_orders (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  -- Opaque, stable and unique: the merchant reference sent to the gateway.
  reference text not null unique
    default ('PRO-' || replace(gen_random_uuid()::text, '-', ''))
    check (reference ~ '^PRO-[0-9a-f]{32}$'),
  -- The purchasing Member: the Payer of the linked Shared expense.
  purchaser_id uuid not null,
  product text not null default 'household_pro' check (product = 'household_pro'),
  currency text not null references public.currencies (code) check (currency = 'INR'),
  amount_minor bigint not null check (amount_minor > 0),
  split text not null check (split in ('equal', 'exact')),
  -- private.roster_version when the split was confirmed.
  roster_version text not null,
  -- The purchaser confirmed that the Household agreed to this split.
  agreed_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- An 'initiated' order lapses after this (nothing has been paid yet).
  expires_at timestamptz not null,
  -- initiated: confirmed, no payment yet. pending: checkout started (an
  -- attempt exists). verified / finalized / failed / review_required: S5-T4.
  -- cancelled: only ever from initiated, before any payment.
  status text not null default 'initiated'
    check (status in ('initiated', 'pending', 'verified', 'finalized', 'failed', 'cancelled', 'review_required')),
  checkout_started_at timestamptz,
  verified_at timestamptz,
  finalized_at timestamptz,
  resolved_at timestamptz,
  review_reason text,
  cancel_reason text
    check (cancel_reason in ('purchaser_cancelled', 'superseded', 'roster_changed', 'expired',
                             'household_archived', 'already_pro', 'not_inr')),
  cancelled_by uuid,
  constraint pro_orders_household_id_id unique (household_id, id),
  constraint pro_orders_purchaser_fk foreign key (household_id, purchaser_id)
    references public.members (household_id, id) deferrable initially deferred,
  constraint pro_orders_cancelled_by_fk foreign key (household_id, cancelled_by)
    references public.members (household_id, id) deferrable initially deferred,
  constraint pro_orders_cancel_reason check ((status = 'cancelled') = (cancel_reason is not null))
);

comment on table public.pro_orders is
  'Household Pro purchase orders. Written only by the purchase functions; current Members read them.';

-- One unresolved purchase per Household.
create unique index pro_orders_one_unresolved on public.pro_orders (household_id)
  where status in ('initiated', 'pending', 'verified', 'review_required');
create index pro_orders_household_idx on public.pro_orders (household_id, created_at desc);

-- The confirmed Share snapshot: every Member who was current at confirmation.
create table public.pro_order_shares (
  household_id uuid not null,
  order_id uuid not null,
  member_id uuid not null,
  amount_minor bigint not null check (amount_minor >= 0),
  -- Joining order: the equal split's remainder went to the first.
  position smallint not null,
  primary key (order_id, member_id),
  constraint pro_order_shares_order_fk foreign key (household_id, order_id)
    references public.pro_orders (household_id, id) on delete cascade,
  constraint pro_order_shares_member_fk foreign key (household_id, member_id)
    references public.members (household_id, id) deferrable initially deferred
);

-- One per checkout start. S5-T4 records the gateway's answer on it.
create table public.pro_payment_attempts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  order_id uuid not null,
  attempt_no integer not null check (attempt_no > 0),
  -- Sent with the gateway call; persisted before it.
  idempotency_key text not null unique default gen_random_uuid()::text,
  provider text not null default 'mockgateway' check (provider = 'mockgateway'),
  -- created: saved, gateway not called yet. pending / uncertain: a payment may
  -- exist. paid / failed / cancelled / review_required: settled by S5-T4.
  status text not null default 'created'
    check (status in ('created', 'pending', 'uncertain', 'paid', 'failed', 'cancelled', 'review_required')),
  provider_order_id text,
  provider_payment_id text,
  provider_status text,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint pro_payment_attempts_order_fk foreign key (household_id, order_id)
    references public.pro_orders (household_id, id) on delete cascade,
  constraint pro_payment_attempts_no unique (order_id, attempt_no)
);
-- One provider payment belongs to one attempt.
create unique index pro_payment_attempts_provider_payment on public.pro_payment_attempts (provider, provider_payment_id)
  where provider_payment_id is not null;
-- At most one attempt per order that may still become a payment.
create unique index pro_payment_attempts_one_open on public.pro_payment_attempts (order_id)
  where status in ('created', 'pending', 'uncertain');

-- The linked Shared expense (S5-T4 sets it at finalization): one per order.
alter table public.expenses add column pro_order_id uuid;
alter table public.expenses add constraint expenses_pro_order_unique unique (pro_order_id);
alter table public.expenses add constraint expenses_pro_order_fk foreign key (household_id, pro_order_id)
  references public.pro_orders (household_id, id) deferrable initially deferred;

-- An entitlement from a purchase names its order, in the same Household, once.
alter table public.household_entitlements
  add constraint household_entitlements_purchase_unique unique (purchase_id),
  add constraint household_entitlements_purchase_fk foreign key (household_id, purchase_id)
    references public.pro_orders (household_id, id) deferrable initially deferred,
  add constraint household_entitlements_purchase_named check ((source = 'purchase') = (purchase_id is not null));

-- Reading: current Members see their Household's orders, Share snapshots and
-- the safe columns of attempts (never the idempotency key or provider ids).
alter table public.pro_orders enable row level security;
alter table public.pro_order_shares enable row level security;
alter table public.pro_payment_attempts enable row level security;
create policy pro_orders_select on public.pro_orders
  for select to authenticated using (public.can_see_household(household_id));
create policy pro_order_shares_select on public.pro_order_shares
  for select to authenticated using (public.can_see_household(household_id));
create policy pro_payment_attempts_select on public.pro_payment_attempts
  for select to authenticated using (public.can_see_household(household_id));
revoke all on public.pro_orders, public.pro_order_shares, public.pro_payment_attempts from anon, authenticated;
grant select on public.pro_orders, public.pro_order_shares to authenticated;
grant select (id, household_id, order_id, attempt_no, provider, status, created_at, updated_at, completed_at)
  on public.pro_payment_attempts to authenticated;

-- The snapshot never changes once confirmed, and a finalized or cancelled
-- order stays that way (a stale observation can't undo it).
create function private.pro_orders_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.household_id, new.reference, new.purchaser_id, new.product, new.currency, new.amount_minor,
      new.split, new.roster_version, new.agreed_at, new.created_at, new.expires_at)
     is distinct from
     (old.household_id, old.reference, old.purchaser_id, old.product, old.currency, old.amount_minor,
      old.split, old.roster_version, old.agreed_at, old.created_at, old.expires_at) then
    raise exception 'order_snapshot_fixed';
  end if;
  if old.status in ('finalized', 'cancelled') and new.status is distinct from old.status then
    raise exception 'order_resolved';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger pro_orders_guard before update on public.pro_orders
  for each row execute function private.pro_orders_guard();

create function private.pro_order_shares_fixed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'order_snapshot_fixed';
end;
$$;

create trigger pro_order_shares_fixed before update on public.pro_order_shares
  for each row execute function private.pro_order_shares_fixed();

create function private.touch_pro_attempt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger pro_payment_attempts_touch before update on public.pro_payment_attempts
  for each row execute function private.touch_pro_attempt();

-- Everyone sees a purchase start, stall or finish at once.
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pro_orders'
  ) then
    alter publication supabase_realtime add table public.pro_orders;
  end if;
end;
$$;

insert into public.activity_kinds (kind) values
  ('pro_purchase_confirmed'), ('pro_purchase_cancelled'), ('pro_checkout_started')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function private.pro_price_minor()
returns bigint
language sql
immutable
set search_path = ''
as $$ select 30000::bigint $$;

-- Which Members share the cost now: every current Member, each membership's
-- start (a rejoin is a new incarnation) and joining order included, so any
-- change since a preview shows.
create function private.roster_version(p_household uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(coalesce(string_agg(m.id::text || '@' || private.member_since(m.id)::text, ','
                                 order by m.created_at, m.colour, m.id), ''))
  from public.members m
  where m.household_id = p_household and m.left_at is null;
$$;

-- The default split for the whole current roster:
-- {roster_version, currency, amount, shares: [{member_id, amount}]} in joining order.
create function private.pro_purchase_preview(p_household uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'roster_version', private.roster_version(p_household),
    'currency', 'INR',
    'amount', private.pro_price_minor(),
    'shares', private.build_shares(p_household, private.pro_price_minor(), 'equal',
      (select array_agg(m.id) from public.members m where m.household_id = p_household and m.left_at is null),
      null));
$$;

-- An order as the app shows it. roster_current: an initiated order still
-- matches the Household's current Members.
create function private.pro_order_json(p_order public.pro_orders)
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
    'resolved_at', p_order.resolved_at,
    'cancel_reason', p_order.cancel_reason,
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

create function private.pro_order_label(p_order public.pro_orders)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select 'Household Pro for ' || h.name || ' (' || private.money_label(p_order.currency, p_order.amount_minor) || ')'
  from public.households h where h.id = p_order.household_id;
$$;

-- Cancels an order that hasn't started checkout. Logs it unless superseded
-- by the same purchaser's new confirmation (which is logged instead).
create function private.cancel_initiated_order(p_order public.pro_orders, p_reason text, p_by public.members)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_why text;
begin
  update public.pro_orders
  set status = 'cancelled', cancel_reason = p_reason, cancelled_by = p_by.id, resolved_at = now()
  where id = p_order.id and status = 'initiated';
  if p_reason = 'superseded' then
    return;
  end if;
  v_why := case p_reason
    when 'purchaser_cancelled' then ''
    when 'roster_changed' then ': the Household''s Members changed since the split was agreed'
    when 'expired' then ': checkout didn''t start within a day'
    when 'household_archived' then ': the Household was archived'
    when 'already_pro' then ': the Household already has Household Pro'
    else ': checkout isn''t available for this Household'
  end;
  perform private.write_activity(p_order.household_id, p_by.id, 'pro_purchase_cancelled',
    case when p_reason = 'purchaser_cancelled'
      then p_by.display_name || ' cancelled the purchase of ' || private.pro_order_label(p_order)
      else 'The purchase of ' || private.pro_order_label(p_order) || ' was cancelled' || v_why
    end,
    p_snapshot => jsonb_build_object('order_id', p_order.id, 'reason', p_reason));
end;
$$;

-- Under the Household lock: lapses the Household's initiated order if it is
-- stale (roster changed) or expired. Returns the unresolved order left, if any.
create function private.current_pro_order(p_household uuid, p_by public.members)
returns public.pro_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.pro_orders;
begin
  select * into v_order from public.pro_orders
  where household_id = p_household and status in ('initiated', 'pending', 'verified', 'review_required');
  if v_order.id is not null and v_order.status = 'initiated' then
    if v_order.roster_version <> private.roster_version(p_household) then
      perform private.cancel_initiated_order(v_order, 'roster_changed', p_by);
      return null;
    elsif v_order.expires_at <= now() then
      perform private.cancel_initiated_order(v_order, 'expired', p_by);
      return null;
    end if;
  end if;
  return v_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- Public calls
-- ---------------------------------------------------------------------------

-- Everything the purchase screen shows, for any current Member (archived
-- Households included): {pro, checkout, order, preview, history}.
-- order: the unresolved order, if any. preview: the default split while
-- checkout is available. history: the 20 most recent orders.
create function public.pro_purchase_status(p_household uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_checkout text;
begin
  if p_household is null or not public.can_see_household(p_household) then
    raise exception 'not_allowed';
  end if;
  v_checkout := private.pro_checkout_status(p_household);
  return jsonb_build_object(
    'pro', private.household_has_pro(p_household),
    'checkout', v_checkout,
    'order', (
      select private.pro_order_json(o) from public.pro_orders o
      where o.household_id = p_household and o.status in ('initiated', 'pending', 'verified', 'review_required')),
    'preview', case when v_checkout = 'available' then private.pro_purchase_preview(p_household) end,
    'history', (
      select coalesce(jsonb_agg(private.pro_order_json(o) order by o.created_at desc), '[]'::jsonb)
      from (select * from public.pro_orders where household_id = p_household order by created_at desc limit 20) o));
end;
$$;

revoke execute on function public.pro_purchase_status(uuid) from public, anon;
grant execute on function public.pro_purchase_status(uuid) to authenticated;

-- The purchaser confirms the split the Household agreed. Returns
-- {status: 'created', order} | {status: 'existing', order} (an unresolved
-- order already exists, or this is a repeat of the purchaser's own) |
-- {status: 'roster_changed', preview} (nothing saved; show the fresh split).
-- Shares: every current Member exactly once (invalid_participant); exact
-- amounts nonnegative and summing to the price (invalid_share, shares_mismatch).
-- Codes: agreement_required, household_archived, already_pro, not_inr,
-- not_allowed (a Demo household, or not the caller's Member).
create function public.confirm_pro_purchase(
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
  v_existing public.pro_orders;
  v_order public.pro_orders;
  v_checkout text;
  v_shares jsonb;
begin
  v_actor := private.act_as(p_actor);
  v_existing := private.current_pro_order(v_actor.household_id, v_actor);
  if v_existing.id is not null and not (v_existing.status = 'initiated' and v_existing.purchaser_id = v_actor.id) then
    return jsonb_build_object('status', 'existing', 'order', private.pro_order_json(v_existing));
  end if;

  v_checkout := private.pro_checkout_status(v_actor.household_id);
  if v_checkout <> 'available' then
    raise exception '%', case v_checkout when 'archived' then 'household_archived' when 'demo' then 'not_allowed' else v_checkout end;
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

  if v_existing.id is not null then
    -- The purchaser's own order, not started: the same split again is a
    -- repeat; a different one replaces it.
    if v_existing.split = p_split and v_shares = (
      select jsonb_agg(jsonb_build_object('member_id', s.member_id, 'amount', s.amount_minor) order by s.position)
      from public.pro_order_shares s where s.order_id = v_existing.id
    ) then
      return jsonb_build_object('status', 'existing', 'order', private.pro_order_json(v_existing));
    end if;
    perform private.cancel_initiated_order(v_existing, 'superseded', v_actor);
  end if;

  insert into public.pro_orders (household_id, purchaser_id, currency, amount_minor, split, roster_version, agreed_at, expires_at)
  values (v_actor.household_id, v_actor.id, 'INR', private.pro_price_minor(), p_split,
          private.roster_version(v_actor.household_id), now(), now() + interval '24 hours')
  returning * into v_order;
  insert into public.pro_order_shares (household_id, order_id, member_id, amount_minor, position)
  select v_actor.household_id, v_order.id, (s->>'member_id')::uuid, (s->>'amount')::bigint, ord
  from jsonb_array_elements(v_shares) with ordinality as t(s, ord);

  perform private.write_activity(v_actor.household_id, v_actor.id, 'pro_purchase_confirmed',
    v_actor.display_name || ' confirmed the split for ' || private.pro_order_label(v_order)
      || '. Checkout is simulated: no real money moves',
    p_snapshot => jsonb_build_object('order_id', v_order.id, 'reference', v_order.reference, 'shares', v_shares));
  return jsonb_build_object('status', 'created', 'order', private.pro_order_json(v_order));
end;
$$;

revoke execute on function public.confirm_pro_purchase(uuid, text, text, uuid[], bigint[], boolean) from public, anon;
grant execute on function public.confirm_pro_purchase(uuid, text, text, uuid[], bigint[], boolean) to authenticated;

-- Cancels an order that hasn't started checkout: its purchaser at any time;
-- anyone once it is stale or expired (which the lock-time check does first).
-- Returns {status}: 'cancelled', or the order's status if it is past
-- 'initiated' (never an error). Codes: order_not_found, not_purchaser.
create function public.cancel_pro_order(p_actor uuid, p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_order public.pro_orders;
begin
  v_actor := private.act_as(p_actor);
  perform private.current_pro_order(v_actor.household_id, v_actor);
  select * into v_order from public.pro_orders where id = p_order and household_id = v_actor.household_id;
  if v_order.id is null then
    raise exception 'order_not_found';
  end if;
  if v_order.status <> 'initiated' then
    return jsonb_build_object('status', v_order.status);
  end if;
  if v_order.purchaser_id <> v_actor.id then
    raise exception 'not_purchaser';
  end if;
  perform private.cancel_initiated_order(v_order, 'purchaser_cancelled', v_actor);
  return jsonb_build_object('status', 'cancelled');
end;
$$;

revoke execute on function public.cancel_pro_order(uuid, uuid) from public, anon;
grant execute on function public.cancel_pro_order(uuid, uuid) to authenticated;

-- The purchaser starts checkout for their confirmed order. Under the lock it
-- rechecks the Household and the roster; then it creates the order's payment
-- attempt and moves the order to 'pending', binding the Share snapshot.
-- S5-T4 then calls the gateway outside the lock with the attempt's
-- idempotency key. Returns:
--   {status: 'started', order, attempt: {id, attempt_no, idempotency_key, reference, amount, currency}}
--   {status: <order status>, order, attempt} when checkout already started (no second attempt)
--   {status: 'roster_changed', preview} (order cancelled; confirm the fresh split)
--   {status: 'household_archived' | 'already_pro' | 'not_inr' | 'expired' | 'cancelled'} (order not usable)
-- Codes: order_not_found, not_purchaser.
create function public.start_pro_checkout(p_actor uuid, p_order uuid)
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
begin
  v_actor := private.act_as(p_actor);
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
  if v_order.status <> 'initiated' then
    select * into v_attempt from public.pro_payment_attempts
    where order_id = v_order.id order by attempt_no desc limit 1;
    return jsonb_build_object('status', v_order.status, 'order', private.pro_order_json(v_order),
      'attempt', case when v_attempt.id is not null then jsonb_build_object(
        'id', v_attempt.id, 'attempt_no', v_attempt.attempt_no, 'status', v_attempt.status,
        'idempotency_key', v_attempt.idempotency_key, 'reference', v_order.reference,
        'amount', v_order.amount_minor, 'currency', v_order.currency) end);
  end if;

  v_checkout := private.pro_checkout_status(v_actor.household_id);
  if v_checkout <> 'available' then
    perform private.cancel_initiated_order(v_order,
      case v_checkout when 'archived' then 'household_archived' when 'already_pro' then 'already_pro' else 'not_inr' end, v_actor);
    return jsonb_build_object('status', case v_checkout when 'archived' then 'household_archived' else v_checkout end);
  end if;
  -- The snapshot must still cover exactly the current Members (the purchaser
  -- among them) and add up to the price.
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
  if v_order.expires_at <= now() then
    perform private.cancel_initiated_order(v_order, 'expired', v_actor);
    return jsonb_build_object('status', 'expired');
  end if;

  insert into public.pro_payment_attempts (household_id, order_id, attempt_no)
  values (v_actor.household_id, v_order.id, 1)
  returning * into v_attempt;
  update public.pro_orders set status = 'pending', checkout_started_at = now()
  where id = v_order.id returning * into v_order;

  perform private.write_activity(v_actor.household_id, v_actor.id, 'pro_checkout_started',
    v_actor.display_name || ' started the simulated checkout for ' || private.pro_order_label(v_order),
    p_snapshot => jsonb_build_object('order_id', v_order.id, 'reference', v_order.reference));
  return jsonb_build_object('status', 'started', 'order', private.pro_order_json(v_order),
    'attempt', jsonb_build_object(
      'id', v_attempt.id, 'attempt_no', v_attempt.attempt_no, 'status', v_attempt.status,
      'idempotency_key', v_attempt.idempotency_key, 'reference', v_order.reference,
      'amount', v_order.amount_minor, 'currency', v_order.currency));
end;
$$;

revoke execute on function public.start_pro_checkout(uuid, uuid) from public, anon;
grant execute on function public.start_pro_checkout(uuid, uuid) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
