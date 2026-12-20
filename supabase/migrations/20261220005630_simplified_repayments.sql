-- Spec 5 (#29), S5-T8: simplified repayment suggestions (story 19), a
-- Household Pro feature.
-- * repayment_simplification(p_household) is the paid read behind the
--   suggestions: every pair's actionable (undisputed) debt that can be netted,
--   plus what is left out and why: a disputed amount, a pair with a pending
--   repayment either way, or a pair with a Former Member. The app computes the
--   suggestions from it (lib/rules/simplify.ts); a suggestion changes nothing.
-- * record_simplified_repayment: the payer records paying someone other than
--   whom they owe, with the legs it settles (the original debts, e.g. A→B ₹500
--   and B→C ₹500 for A paying C ₹500). One simplified_repayments row plus one
--   ordinary pending repayment (settlements row) per leg, in one transaction
--   under the Household lock, after checking again that every leg's pair is
--   still eligible and owes at least that much (suggestion_changed) and that
--   the legs carry exactly the amount from payer to recipient (invalid_legs).
--   Because the legs are pending repayments, the existing repayable and
--   duplicate checks refuse any second repayment against the same amounts.
-- * Only the recipient confirms (or rejects) it, and the payer may withdraw
--   it, like any repayment. Its legs change together: confirmed legs are
--   Settlements, so the ledger counts each once, both pairs clear and every
--   net balance stays as it was. A leg can't be confirmed, rejected, withdrawn
--   or reminded on its own (part_of_simplified_repayment).
-- * Recording is a paid write (private.act_as_pro: active Member, not
--   archived, Pro). Confirming, rejecting and withdrawing one already recorded
--   are settlement actions, like repayments: not paid, allowed when archived
--   and for a Former Member party.
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: simplified repayments").

create table public.simplified_repayments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  -- Who paid, and to whom (not whom they owed directly).
  payer_id uuid not null,
  recipient_id uuid not null,
  currency text not null references public.currencies (code),
  amount_minor bigint not null check (amount_minor > 0),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected', 'cancelled')),
  reject_reason text check (reject_reason is null or char_length(reject_reason) between 1 and 200),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint simplified_repayments_household_id_id unique (household_id, id),
  constraint simplified_repayments_not_self check (payer_id <> recipient_id),
  constraint simplified_repayments_resolved check ((status = 'pending') = (resolved_at is null)),
  constraint simplified_repayments_payer_fk foreign key (household_id, payer_id)
    references public.members (household_id, id) deferrable initially deferred,
  constraint simplified_repayments_recipient_fk foreign key (household_id, recipient_id)
    references public.members (household_id, id) deferrable initially deferred
);
create index simplified_repayments_household_idx on public.simplified_repayments (household_id, created_at desc);

-- A leg: an ordinary repayment row that belongs to a simplified repayment.
alter table public.settlements add column simplified_id uuid;
alter table public.settlements add constraint settlements_simplified_fk foreign key (household_id, simplified_id)
  references public.simplified_repayments (household_id, id) on delete cascade;
create index settlements_simplified_idx on public.settlements (simplified_id) where simplified_id is not null;

alter table public.simplified_repayments enable row level security;
create policy simplified_repayments_select on public.simplified_repayments
  for select to authenticated using (public.can_see_household(household_id));
-- A Former Member sees one whose legs they can see (they were a party).
create policy simplified_repayments_former_select on public.simplified_repayments
  for select to authenticated using (
    exists (select 1 from public.settlements s where s.simplified_id = simplified_repayments.id)
  );
revoke all on public.simplified_repayments from anon, authenticated;
grant select on public.simplified_repayments to authenticated;
alter publication supabase_realtime add table public.simplified_repayments;

insert into public.activity_kinds (kind) values
  ('simplified_repayment_recorded'), ('simplified_repayment_confirmed'),
  ('simplified_repayment_rejected'), ('simplified_repayment_cancelled')
on conflict do nothing;

-- A leg changes only with its simplified repayment.
create function private.settlements_leg_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.simplified_id is not null
     and coalesce(current_setting('chore_swap.simplified_legs', true), '') <> 'on' then
    raise exception 'part_of_simplified_repayment';
  end if;
  return new;
end;
$$;
create trigger settlements_leg_guard
  before update on public.settlements
  for each row execute function private.settlements_leg_guard();

-- A simplified repayment goes when its last leg does (e.g. a Demo reset
-- deleting the Household's repayments).
create function private.simplified_repayment_orphaned()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.simplified_repayments sr
  where sr.id = old.simplified_id
    and not exists (select 1 from public.settlements s where s.simplified_id = old.simplified_id);
  return null;
end;
$$;
create trigger settlements_simplified_orphaned
  after delete on public.settlements
  for each row when (old.simplified_id is not null)
  execute function private.simplified_repayment_orphaned();

-- ---------------------------------------------------------------------------
-- What can be netted
-- ---------------------------------------------------------------------------

-- Every pair with something between them: who owes whom actionably
-- (undisputed, after confirmed Settlements), the gross disputed amount, and
-- why the pair can't be netted (null when it can): 'former_member' if either
-- has left, else 'pending' if a repayment between them (in either direction,
-- a leg included) waits for confirmation.
create function private.simplifiable_pairs(p_household uuid)
returns table (debtor_id uuid, creditor_id uuid, amount_minor bigint, disputed_minor bigint, left_out text)
language sql
stable
security definer
set search_path = ''
as $$
  with sums as (
    select
      least(l.debtor_id, l.creditor_id) as a,
      greatest(l.debtor_id, l.creditor_id) as b,
      -- Positive: a owes b.
      sum(case when l.disputed then 0 when l.debtor_id < l.creditor_id then l.amount_minor else -l.amount_minor end) as net,
      sum(case when l.disputed then l.amount_minor else 0 end) as disputed
    from private.ledger_entries l
    where l.household_id = p_household and l.debtor_id <> l.creditor_id
    group by 1, 2
  )
  select
    case when s.net >= 0 then s.a else s.b end,
    case when s.net >= 0 then s.b else s.a end,
    abs(s.net)::bigint,
    s.disputed::bigint,
    case
      when exists (select 1 from public.members m where m.id in (s.a, s.b) and m.left_at is not null) then 'former_member'
      when exists (
        select 1 from public.settlements st
        where st.household_id = p_household and st.status = 'pending'
          and ((st.payer_id = s.a and st.recipient_id = s.b) or (st.payer_id = s.b and st.recipient_id = s.a))
      ) then 'pending'
    end
  from sums s
  where s.net <> 0 or s.disputed <> 0;
$$;

-- The suggestions' input, for current Members of a Pro Household (archived
-- ones too: it only reads). {debts: [{debtor_id, creditor_id, amount}] that
-- can be netted, left_out: [{debtor_id, creditor_id, amount, disputed,
-- reason}]} where reason is 'former_member', 'pending' or 'disputed' (a pair
-- whose disputed amount is left out; its undisputed amount may still be in
-- debts).
create function public.repayment_simplification(p_household uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_pro_reader(p_household);
  return jsonb_build_object(
    'debts', coalesce((
      select jsonb_agg(jsonb_build_object('debtor_id', p.debtor_id, 'creditor_id', p.creditor_id, 'amount', p.amount_minor)
        order by p.debtor_id, p.creditor_id)
      from private.simplifiable_pairs(p_household) p
      where p.left_out is null and p.amount_minor > 0
    ), '[]'::jsonb),
    'left_out', coalesce((
      select jsonb_agg(jsonb_build_object('debtor_id', p.debtor_id, 'creditor_id', p.creditor_id, 'amount', p.amount_minor,
          'disputed', p.disputed_minor, 'reason', coalesce(p.left_out, 'disputed'))
        order by p.debtor_id, p.creditor_id)
      from private.simplifiable_pairs(p_household) p
      where p.left_out is not null or p.disputed_minor > 0
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Recording and answering
-- ---------------------------------------------------------------------------

-- "Asha → Bo ₹500, Bo → Chen ₹500": a simplified repayment's legs.
create function private.simplified_legs_label(p_simplified uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select string_agg(payer.display_name || ' → ' || recipient.display_name || ' '
      || private.money_label(s.currency, s.amount_minor), ', ' order by s.created_at, s.id)
  from public.settlements s
  join public.members payer on payer.id = s.payer_id
  join public.members recipient on recipient.id = s.recipient_id
  where s.simplified_id = p_simplified;
$$;

-- "Asha's simplified repayment of ₹500.00 to Chen"
create function private.simplified_label(p_simplified public.simplified_repayments)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select payer.display_name || '''s simplified repayment of '
    || private.money_label(p_simplified.currency, p_simplified.amount_minor) || ' to ' || recipient.display_name
  from public.members payer, public.members recipient
  where payer.id = p_simplified.payer_id and recipient.id = p_simplified.recipient_id;
$$;

-- The Household's simplified repayment, or repayment_not_found.
create function private.household_simplified(p_household uuid, p_simplified uuid)
returns public.simplified_repayments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.simplified_repayments;
begin
  select * into v_row from public.simplified_repayments where id = p_simplified and household_id = p_household;
  if not found then
    raise exception 'repayment_not_found';
  end if;
  return v_row;
end;
$$;

-- Notifies everyone in its legs except p_except.
create function private.notify_simplified(p_simplified uuid, p_except uuid, p_kind text, p_summary text, p_activity bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid;
begin
  for v_member in
    select m from (
      select s.payer_id as m from public.settlements s where s.simplified_id = p_simplified
      union select s.recipient_id from public.settlements s where s.simplified_id = p_simplified
    ) x where m <> p_except
  loop
    perform private.notify_money(v_member, p_kind, p_summary, p_activity, jsonb_build_object('simplified_id', p_simplified));
  end loop;
end;
$$;

-- The acting Member records paying p_recipient p_amount minor units as a
-- simplified repayment settling p_legs: a JSON array of {debtor_id,
-- creditor_id, amount}, at least two, one per pair, carrying exactly p_amount
-- from the actor to p_recipient with no circle among them (invalid_legs).
-- Every leg's pair must still be one that can be netted and owe at least the
-- leg's amount, and p_amount can't be more than the actor owes, or the
-- recipient is owed, overall among those debts (suggestion_changed). Pending until p_recipient confirms. Returns its id.
create function public.record_simplified_repayment(p_actor uuid, p_recipient uuid, p_amount bigint, p_legs jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_recipient public.members;
  v_currency text;
  v_id uuid;
  v_leg record;
  v_owes bigint;
  v_owed bigint;
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_pro(p_actor);
  select * into v_recipient from public.members
  where id = p_recipient and household_id = v_actor.household_id and id <> v_actor.id and left_at is null;
  if not found then
    raise exception 'invalid_recipient';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000000000 then
    raise exception 'invalid_amount';
  end if;
  if p_legs is null or jsonb_typeof(p_legs) <> 'array' or jsonb_array_length(p_legs) < 2 or jsonb_array_length(p_legs) > 100
     or exists (select 1 from jsonb_array_elements(p_legs) e where jsonb_typeof(e) <> 'object') then
    raise exception 'invalid_legs';
  end if;

  create temporary table if not exists pg_temp.simplified_legs (ord bigint, debtor_id uuid, creditor_id uuid, amount bigint)
    on commit drop;
  truncate pg_temp.simplified_legs;
  begin
    insert into pg_temp.simplified_legs
    select e.ord, (e.leg->>'debtor_id')::uuid, (e.leg->>'creditor_id')::uuid, (e.leg->>'amount')::bigint
    from jsonb_array_elements(p_legs) with ordinality as e (leg, ord);
  exception when others then
    raise exception 'invalid_legs';
  end;
  if exists (
    select 1 from pg_temp.simplified_legs
    where debtor_id is null or creditor_id is null or amount is null or amount <= 0 or debtor_id = creditor_id
  ) or (select count(*) from pg_temp.simplified_legs)
       <> (select count(distinct (least(debtor_id, creditor_id), greatest(debtor_id, creditor_id))) from pg_temp.simplified_legs) then
    raise exception 'invalid_legs';
  end if;
  -- The legs carry exactly p_amount from the actor to the recipient; everyone else passes on what they're paid.
  if exists (
    select 1
    from (
      select m, sum(flow) as flow from (
        select debtor_id as m, amount as flow from pg_temp.simplified_legs
        union all select creditor_id, -amount from pg_temp.simplified_legs
        union all select v_actor.id, 0
        union all select p_recipient, 0
      ) f group by m
    ) n
    where n.flow <> case when n.m = v_actor.id then p_amount when n.m = p_recipient then -p_amount else 0 end
  ) then
    raise exception 'invalid_legs';
  end if;
  -- No circle: the legs only lead from the actor towards the recipient. Peel
  -- off Members nobody pays in the legs until none are left.
  create temporary table if not exists pg_temp.simplified_open (debtor_id uuid, creditor_id uuid) on commit drop;
  truncate pg_temp.simplified_open;
  insert into pg_temp.simplified_open select debtor_id, creditor_id from pg_temp.simplified_legs;
  loop
    delete from pg_temp.simplified_open o
    where not exists (select 1 from pg_temp.simplified_open i where i.creditor_id = o.debtor_id);
    exit when not found;
  end loop;
  if exists (select 1 from pg_temp.simplified_open) then
    raise exception 'invalid_legs';
  end if;
  -- Every leg is still a debt that can be netted, at least that large.
  if exists (
    select 1 from pg_temp.simplified_legs leg
    where not exists (
      select 1 from private.simplifiable_pairs(v_actor.household_id) p
      where p.debtor_id = leg.debtor_id and p.creditor_id = leg.creditor_id
        and p.left_out is null and p.amount_minor >= leg.amount
    )
  ) then
    raise exception 'suggestion_changed';
  end if;
  -- No more than the actor owes overall, or the recipient is owed overall, among those debts.
  with eligible as (
    select p.debtor_id, p.creditor_id, p.amount_minor from private.simplifiable_pairs(v_actor.household_id) p
    where p.left_out is null and p.amount_minor > 0
  ), nets as (
    select m, sum(amount) as net from (
      select creditor_id as m, amount_minor as amount from eligible
      union all select debtor_id, -amount_minor from eligible
    ) x group by m
  )
  select coalesce((select -net from nets where m = v_actor.id), 0), coalesce((select net from nets where m = p_recipient), 0)
  into v_owes, v_owed;
  if p_amount > v_owes or p_amount > v_owed then
    raise exception 'suggestion_changed';
  end if;

  select currency into v_currency from public.households where id = v_actor.household_id;
  insert into public.simplified_repayments (household_id, payer_id, recipient_id, currency, amount_minor)
  values (v_actor.household_id, v_actor.id, p_recipient, v_currency, p_amount)
  returning id into v_id;
  -- One leg at a time, in the order given, so they read in that order (created_at).
  for v_leg in select * from pg_temp.simplified_legs order by ord loop
    insert into public.settlements (household_id, payer_id, recipient_id, currency, amount_minor, simplified_id, created_at)
    values (v_actor.household_id, v_leg.debtor_id, v_leg.creditor_id, v_currency, v_leg.amount, v_id, clock_timestamp());
  end loop;

  v_summary := v_actor.display_name || ' says they paid ' || v_recipient.display_name || ' '
    || private.money_label(v_currency, p_amount) || ' as a simplified repayment, settling '
    || private.simplified_legs_label(v_id) || '. Waiting for ' || v_recipient.display_name || ' to confirm';
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'simplified_repayment_recorded', v_summary,
    p_snapshot => jsonb_build_object('simplified_id', v_id, 'amount', p_amount, 'currency', v_currency, 'legs', p_legs));
  perform private.notify_simplified(v_id, v_actor.id, 'simplified_repayment_recorded', v_summary, v_activity);
  return v_id;
end;
$$;

-- Moves a pending simplified repayment and all its legs to p_status together.
create function private.resolve_simplified(p_simplified uuid, p_status text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('chore_swap.simplified_legs', 'on', true);
  update public.settlements
  set status = p_status, resolved_at = now(), reject_reason = case when p_status = 'rejected' then p_reason end
  where simplified_id = p_simplified and status = 'pending';
  perform set_config('chore_swap.simplified_legs', 'off', true);
  update public.simplified_repayments
  set status = p_status, resolved_at = now(), reject_reason = case when p_status = 'rejected' then p_reason end
  where id = p_simplified;
end;
$$;

-- The recipient confirms receiving it: every leg becomes a Settlement, once.
-- Returns {status}: 'confirmed', or its final status if no longer pending.
create function public.confirm_simplified_repayment(p_actor uuid, p_repayment uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_row public.simplified_repayments;
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_party(p_actor);
  v_row := private.household_simplified(v_actor.household_id, p_repayment);
  if v_row.recipient_id <> v_actor.id then
    raise exception 'not_recipient';
  end if;
  if v_row.status <> 'pending' then
    return jsonb_build_object('status', v_row.status);
  end if;
  perform private.resolve_simplified(p_repayment, 'confirmed', null);
  v_summary := v_actor.display_name || ' confirmed receiving ' || private.simplified_label(v_row)
    || ', settling ' || private.simplified_legs_label(p_repayment);
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'simplified_repayment_confirmed', v_summary,
    p_snapshot => jsonb_build_object('simplified_id', p_repayment));
  perform private.notify_simplified(p_repayment, v_actor.id, 'simplified_repayment_confirmed', v_summary, v_activity);
  return jsonb_build_object('status', 'confirmed');
end;
$$;

-- The recipient says it didn't arrive, optionally why. Returns {status}.
create function public.reject_simplified_repayment(p_actor uuid, p_repayment uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_row public.simplified_repayments;
  v_reason text := nullif(btrim(p_reason), '');
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_party(p_actor);
  v_row := private.household_simplified(v_actor.household_id, p_repayment);
  if v_row.recipient_id <> v_actor.id then
    raise exception 'not_recipient';
  end if;
  if v_reason is not null and char_length(v_reason) > 200 then
    raise exception 'invalid_note';
  end if;
  if v_row.status <> 'pending' then
    return jsonb_build_object('status', v_row.status);
  end if;
  perform private.resolve_simplified(p_repayment, 'rejected', v_reason);
  v_summary := v_actor.display_name || ' didn''t confirm ' || private.simplified_label(v_row)
    || coalesce('. Reason: ' || v_reason, '');
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'simplified_repayment_rejected', v_summary,
    p_snapshot => jsonb_build_object('simplified_id', p_repayment));
  perform private.notify_simplified(p_repayment, v_actor.id, 'simplified_repayment_rejected', v_summary, v_activity);
  return jsonb_build_object('status', 'rejected');
end;
$$;

-- The payer withdraws it while pending. Returns {status}.
create function public.cancel_simplified_repayment(p_actor uuid, p_repayment uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_row public.simplified_repayments;
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_party(p_actor);
  v_row := private.household_simplified(v_actor.household_id, p_repayment);
  if v_row.payer_id <> v_actor.id then
    raise exception 'not_payer';
  end if;
  if v_row.status <> 'pending' then
    return jsonb_build_object('status', v_row.status);
  end if;
  perform private.resolve_simplified(p_repayment, 'cancelled', null);
  v_summary := v_actor.display_name || ' withdrew ' || private.simplified_label(v_row);
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'simplified_repayment_cancelled', v_summary,
    p_snapshot => jsonb_build_object('simplified_id', p_repayment));
  perform private.notify_simplified(p_repayment, v_actor.id, 'simplified_repayment_cancelled', v_summary, v_activity);
  return jsonb_build_object('status', 'cancelled');
end;
$$;

revoke execute on function public.repayment_simplification(uuid) from public, anon;
grant execute on function public.repayment_simplification(uuid) to authenticated;
revoke execute on function public.record_simplified_repayment(uuid, uuid, bigint, jsonb) from public, anon;
grant execute on function public.record_simplified_repayment(uuid, uuid, bigint, jsonb) to authenticated;
revoke execute on function public.confirm_simplified_repayment(uuid, uuid) from public, anon;
grant execute on function public.confirm_simplified_repayment(uuid, uuid) to authenticated;
revoke execute on function public.reject_simplified_repayment(uuid, uuid, text) from public, anon;
grant execute on function public.reject_simplified_repayment(uuid, uuid, text) to authenticated;
revoke execute on function public.cancel_simplified_repayment(uuid, uuid) from public, anon;
grant execute on function public.cancel_simplified_repayment(uuid, uuid) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
