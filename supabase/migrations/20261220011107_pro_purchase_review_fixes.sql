-- Spec 5 (#29), S5-T3 (#44): review fixes for 20261220005339_pro_purchase_orders.sql.
-- * private.roster_version hashes membership starts as epoch numbers: text
--   casts of timestamptz follow the session's TimeZone and DateStyle, which
--   could make an unchanged roster look changed.
-- * Expiry is checked against clock_timestamp(): now() is the transaction's
--   start, so a call that waited for the Household lock past expiry could
--   still start checkout.
-- Bodies are otherwise unchanged.

create or replace function private.roster_version(p_household uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(coalesce(string_agg(m.id::text || '@' || extract(epoch from private.member_since(m.id))::text, ','
                                 order by m.created_at, m.colour, m.id), ''))
  from public.members m
  where m.household_id = p_household and m.left_at is null;
$$;

create or replace function private.current_pro_order(p_household uuid, p_by public.members)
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
    elsif v_order.expires_at <= clock_timestamp() then
      perform private.cancel_initiated_order(v_order, 'expired', p_by);
      return null;
    end if;
  end if;
  return v_order;
end;
$$;

create or replace function public.start_pro_checkout(p_actor uuid, p_order uuid)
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
  if v_order.expires_at <= clock_timestamp() then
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
