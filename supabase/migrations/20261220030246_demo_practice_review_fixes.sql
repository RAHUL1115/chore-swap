-- Spec 5 (#29), S5-T11 (#52): review fixes for Demo practice (Codex gpt-6.3-astra review).
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: Demo practice").
--
-- * Each practice checkout has its own id; finish_demo_checkout takes it, so a
--   stale tab can't end a newer practice (practice_changed).
-- * finish_demo_checkout takes p_today: the practice expense is dated on the
--   Demo's own (browser) date, as its Chores are (private.chore_today).
-- * start_demo_checkout refuses multi-dimensional arrays and any share that
--   didn't come out as a nonnegative number (invalid_share).

alter table public.demo_checkout_practice add column id uuid not null default gen_random_uuid();
alter table public.demo_checkout_practice add constraint demo_checkout_practice_id_key unique (id);

create or replace function private.demo_practice_json(p_practice public.demo_checkout_practice)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when p_practice.household_id is null then null else jsonb_build_object(
    'id', p_practice.id,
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

-- As before (20261220025049), refusing malformed share arrays too.
create or replace function public.start_demo_checkout(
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
  -- One-dimensional arrays only: build_shares reads amounts by one subscript.
  if coalesce(array_ndims(p_participants), 1) > 1 or coalesce(array_ndims(p_amounts), 1) > 1 then
    raise exception 'invalid_share';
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
  if exists (select 1 from jsonb_array_elements(v_shares) s
             where coalesce(jsonb_typeof(s->'amount'), 'null') <> 'number' or (s->>'amount')::bigint < 0) then
    raise exception 'invalid_share';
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


drop function public.finish_demo_checkout(uuid, text);

-- Ends the pending practice checkout p_practice as the purchaser chooses:
-- 'success' (records the practice Shared expense, dated p_today, the Demo's
-- own date), 'cancel' or 'fail'. Repeating it after the practice ended
-- returns its outcome unchanged. Returns {status, practice}. Codes:
-- not_allowed, invalid_today, practice_not_found, practice_changed (another
-- practice is current), not_purchaser, invalid_outcome.
create function public.finish_demo_checkout(p_actor uuid, p_practice uuid, p_outcome text, p_today date)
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
  v_today date;
begin
  v_actor := private.act_as_demo(p_actor);
  v_today := private.chore_today(v_actor.household_id, p_today);
  select * into v_practice from public.demo_checkout_practice where household_id = v_actor.household_id;
  if v_practice.household_id is null then
    raise exception 'practice_not_found';
  end if;
  if p_practice is distinct from v_practice.id then
    raise exception 'practice_changed';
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
            'Household Pro upgrade (practice)', v_today, v_practice.split)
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

revoke execute on function public.finish_demo_checkout(uuid, uuid, text, date) from public, anon;
grant execute on function public.finish_demo_checkout(uuid, uuid, text, date) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
