-- Spec 4, S4-T10: Former Members settle what's still open (story 30, ADR 0002).
-- * Leaving or removal ends Household access at once (S4-T2, S4-T4); pending
--   repayments, Disputes and every ledger item stay as they were, between the
--   original counterparties.
-- * A pair (Former Member, counterparty) is open while their actionable
--   (undisputed) net isn't zero, an item between them is disputed, a
--   repayment between them is pending, or a Dispute between them (one
--   disputes the other's expense) is open (private.pair_open). The Former
--   Member's Account sees only its open pairs, by narrow extra select
--   policies: the expenses and the Share rows that make the debt between
--   the two (never third parties' Shares), pending and confirmed repayments
--   between the two, and Disputes they are a party to (disputer or Payer).
--   A third party's Dispute shows only as the item being disputed
--   (ledger_entries.disputed, now read through public.expense_disputed).
--   Nothing else: no Household, Member, Chore or Activity rows, so Realtime
--   (which applies the same policies) sends nothing unrelated. Access ends
--   when the last pair closes; it is never general membership.
-- * They act through private.act_as_party (their own Account's Member, active
--   or former; the same Household lock): record, cancel and remind their
--   repayments, confirm or reject ones to them, respond to Disputes of their
--   expenses, resolve or withdraw their own Disputes. They can't open
--   Disputes, record or edit expenses, or do anything else (act_as still
--   refuses them).
-- * A departed Payer may only reverse an expense whose counterparties are all
--   still open with them, or lower open counterparties' Shares
--   (reduce_expense): never raise one, add anyone, or change their own Share.
--   Both work in an archived Household.
-- * public.former_households() lists where the caller has open items;
--   public.former_household(p_household) gives the limited view's names.
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions: Former Member settlements").

-- ---------------------------------------------------------------------------
-- What is open between two Members
-- ---------------------------------------------------------------------------

-- Whether any open Dispute holds the expense out of actionable balances.
-- Security definer so a Former Member sees an item is disputed without
-- seeing a third party's Dispute.
create function public.expense_disputed(p_expense uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.disputes d where d.expense_id = p_expense and d.status = 'open');
$$;

-- Same rows and columns as before; disputed now comes from expense_disputed.
create or replace view public.ledger_entries with (security_invoker = true) as
select
  e.household_id,
  'expense'::text as source,
  e.id as source_id,
  s.member_id as debtor_id,
  e.payer_id as creditor_id,
  s.amount_minor,
  e.spent_on as occurred_on,
  e.currency,
  public.expense_disputed(e.id) as disputed
from public.expenses e
join public.expense_shares s on s.expense_id = e.id
where e.reversed_at is null and s.member_id <> e.payer_id and s.amount_minor > 0
union all
select
  st.household_id,
  'settlement'::text,
  st.id,
  st.recipient_id,
  st.payer_id,
  st.amount_minor,
  st.created_at::date,
  st.currency,
  false
from public.settlements st
where st.status = 'confirmed';
revoke all on public.ledger_entries from anon, authenticated;
grant select on public.ledger_entries to authenticated;

-- True while something between p_a and p_b is unsettled: a non-zero
-- actionable net, a disputed item, a pending repayment either way, or an open
-- Dispute by one of the other's expense.
create function private.pair_open(p_household uuid, p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_a is not null and p_b is not null and p_a <> p_b and (
    exists (
      select 1 from public.settlements st
      where st.household_id = p_household and st.status = 'pending'
        and ((st.payer_id = p_a and st.recipient_id = p_b) or (st.payer_id = p_b and st.recipient_id = p_a))
    )
    or exists (
      select 1 from public.disputes d join public.expenses e on e.id = d.expense_id
      where d.household_id = p_household and d.status = 'open'
        and ((d.member_id = p_a and e.payer_id = p_b) or (d.member_id = p_b and e.payer_id = p_a))
    )
    or exists (
      select 1 from public.ledger_entries l
      where l.household_id = p_household and l.disputed
        and ((l.debtor_id = p_a and l.creditor_id = p_b) or (l.debtor_id = p_b and l.creditor_id = p_a))
    )
    or coalesce((
      select sum(case when l.debtor_id = p_a then l.amount_minor else -l.amount_minor end)
      from public.ledger_entries l
      where l.household_id = p_household and not l.disputed
        and ((l.debtor_id = p_a and l.creditor_id = p_b) or (l.debtor_id = p_b and l.creditor_id = p_a))
    ), 0) <> 0
  );
$$;

-- ---------------------------------------------------------------------------
-- The Former Member's narrow reads
-- ---------------------------------------------------------------------------

-- The caller's Former Member in p_household, or null (also when they are a
-- current Member: they read through can_see_household instead).
create function public.former_member(p_household uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id from public.members m
  where m.household_id = p_household and m.account_id = (select auth.uid()) and m.left_at is not null;
$$;

-- A repayment between the caller's Former Member and an open counterparty.
create function public.former_sees_pair(p_household uuid, p_a uuid, p_b uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := public.former_member(p_household);
begin
  if v_me is null or (p_a <> v_me and p_b <> v_me) then
    return false;
  end if;
  return private.pair_open(p_household, p_a, p_b);
end;
$$;

-- A Share row that makes debt between the caller's Former Member and an open
-- counterparty: their own Share of someone's expense, or a counterparty's
-- Share of theirs. Never a third party's Share.
create function public.former_sees_share(p_household uuid, p_expense uuid, p_member uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := public.former_member(p_household);
  v_payer uuid;
begin
  if v_me is null then
    return false;
  end if;
  select payer_id into v_payer from public.expenses where id = p_expense and household_id = p_household;
  if p_member = v_me and v_payer <> v_me then
    return private.pair_open(p_household, v_me, v_payer);
  elsif v_payer = v_me and p_member <> v_me then
    return private.pair_open(p_household, v_me, p_member);
  end if;
  return false;
end;
$$;

-- An expense behind an open pair of the caller's Former Member (evidence).
create function public.former_sees_expense(p_household uuid, p_expense uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := public.former_member(p_household);
begin
  if v_me is null then
    return false;
  end if;
  return exists (
    select 1 from public.expense_shares s
    where s.expense_id = p_expense and s.household_id = p_household and s.amount_minor > 0
      and (s.member_id = v_me or (select payer_id from public.expenses where id = p_expense) = v_me)
      and public.former_sees_share(p_household, p_expense, s.member_id)
  );
end;
$$;

-- A Dispute the caller's Former Member is a party to (disputer, or Payer of
-- the expense), while that pair is open.
create function public.former_sees_dispute(p_household uuid, p_expense uuid, p_disputer uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := public.former_member(p_household);
  v_payer uuid;
begin
  if v_me is null then
    return false;
  end if;
  select payer_id into v_payer from public.expenses where id = p_expense and household_id = p_household;
  if p_disputer <> v_me and v_payer <> v_me then
    return false;
  end if;
  return private.pair_open(p_household, p_disputer, v_payer);
end;
$$;

create policy settlements_former_select on public.settlements
  for select to authenticated
  using (status in ('pending', 'confirmed') and public.former_sees_pair(household_id, payer_id, recipient_id));
create policy disputes_former_select on public.disputes
  for select to authenticated
  using (public.former_sees_dispute(household_id, expense_id, member_id));
create policy expenses_former_select on public.expenses
  for select to authenticated
  using (public.former_sees_expense(household_id, id));
create policy expense_shares_former_select on public.expense_shares
  for select to authenticated
  using (public.former_sees_share(household_id, expense_id, member_id));

-- Households where the caller, as a Former Member, still has something open,
-- newest departure first. Only what the limited view needs.
create function public.former_households()
returns table (id uuid, name text, currency text, member_id uuid, archived boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select h.id, h.name, h.currency, m.id, h.archived_at is not null
  from public.members m
  join public.households h on h.id = m.household_id
  where m.account_id = (select auth.uid()) and m.left_at is not null
    and exists (
      select 1 from public.members x
      where x.household_id = m.household_id and private.pair_open(m.household_id, m.id, x.id)
    )
  order by m.left_at desc
  limit 50;
$$;

-- The limited view's frame: {id, name, currency, archived, member: {id,
-- display_name, colour}, counterparties: [{id, display_name, colour, former}]}
-- (open counterparties only). not_allowed when the caller isn't a Former
-- Member of it or nothing is open any more.
create function public.former_household(p_household uuid)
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
  select * into v_household from public.households where id = p_household;
  return jsonb_build_object(
    'id', v_household.id, 'name', v_household.name, 'currency', v_household.currency,
    'archived', v_household.archived_at is not null,
    'member', jsonb_build_object('id', v_me.id, 'display_name', v_me.display_name, 'colour', v_me.colour),
    'counterparties', v_counterparties);
end;
$$;

-- ---------------------------------------------------------------------------
-- Acting as a party to open items
-- ---------------------------------------------------------------------------

-- Like private.act_as (takes the Household lock, returns the Member), but
-- also lets the caller act as their own Former Member: only for the
-- settlement actions below, which check what that Member is a party to.
create function private.act_as_party(p_actor uuid)
returns public.members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members;
begin
  if public.can_act_as(p_actor) then
    return private.act_as(p_actor);
  end if;
  select * into v_member from public.members
  where id = p_actor and account_id = (select auth.uid()) and left_at is not null;
  if not found then
    raise exception 'not_allowed';
  end if;
  perform private.lock_household(v_member.household_id);
  select * into v_member from public.members where id = p_actor and account_id = (select auth.uid());
  if not found then
    raise exception 'not_allowed';
  end if;
  return v_member;
end;
$$;

-- S4-T9's repayment and Dispute actions, unchanged except that they act
-- through act_as_party, so a Former Member can settle (open_dispute keeps
-- act_as: a Former Member can't open a new Dispute). Each still checks the
-- actor is the payer, recipient, Payer or disputer.

create or replace function public.record_repayment(p_actor uuid, p_recipient uuid, p_amount bigint, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_recipient public.members;
  v_note text := nullif(btrim(p_note), '');
  v_currency text;
  v_id uuid;
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_party(p_actor);
  select * into v_recipient from public.members
  where id = p_recipient and household_id = v_actor.household_id and id <> v_actor.id;
  if not found then
    raise exception 'invalid_recipient';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000000000 then
    raise exception 'invalid_amount';
  end if;
  if v_note is not null and char_length(v_note) > 200 then
    raise exception 'invalid_note';
  end if;
  if exists (
    select 1 from public.settlements
    where household_id = v_actor.household_id and payer_id = v_actor.id and recipient_id = p_recipient
      and status = 'pending' and amount_minor = p_amount
  ) then
    raise exception 'duplicate_repayment';
  end if;
  if p_amount > private.repayable(v_actor.household_id, v_actor.id, p_recipient) then
    raise exception 'exceeds_balance';
  end if;

  select currency into v_currency from public.households where id = v_actor.household_id;
  insert into public.settlements (household_id, payer_id, recipient_id, currency, amount_minor, note)
  values (v_actor.household_id, v_actor.id, p_recipient, v_currency, p_amount, v_note)
  returning id into v_id;

  v_summary := v_actor.display_name || ' says they repaid ' || v_recipient.display_name || ' '
    || private.money_label(v_currency, p_amount) || coalesce(' (' || v_note || ')', '')
    || '. Waiting for ' || v_recipient.display_name || ' to confirm';
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'repayment_recorded', v_summary,
    p_snapshot => jsonb_build_object('repayment_id', v_id, 'amount', p_amount, 'currency', v_currency));
  perform private.notify_money(p_recipient, 'repayment_recorded', v_summary, v_activity,
    jsonb_build_object('repayment_id', v_id));
  return v_id;
end;
$$;

create or replace function public.confirm_repayment(p_actor uuid, p_repayment uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_settlement public.settlements;
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_party(p_actor);
  v_settlement := private.household_settlement(v_actor.household_id, p_repayment);
  if v_settlement.recipient_id <> v_actor.id then
    raise exception 'not_recipient';
  end if;
  if v_settlement.status <> 'pending' then
    return jsonb_build_object('status', v_settlement.status);
  end if;
  update public.settlements set status = 'confirmed', resolved_at = now() where id = p_repayment;
  v_summary := v_actor.display_name || ' confirmed receiving ' || private.repayment_label(v_settlement);
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'repayment_confirmed', v_summary,
    p_snapshot => jsonb_build_object('repayment_id', p_repayment));
  perform private.notify_money(v_settlement.payer_id, 'repayment_confirmed', v_summary, v_activity,
    jsonb_build_object('repayment_id', p_repayment));
  return jsonb_build_object('status', 'confirmed');
end;
$$;

create or replace function public.reject_repayment(p_actor uuid, p_repayment uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_settlement public.settlements;
  v_reason text := nullif(btrim(p_reason), '');
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_party(p_actor);
  v_settlement := private.household_settlement(v_actor.household_id, p_repayment);
  if v_settlement.recipient_id <> v_actor.id then
    raise exception 'not_recipient';
  end if;
  if v_reason is not null and char_length(v_reason) > 200 then
    raise exception 'invalid_note';
  end if;
  if v_settlement.status <> 'pending' then
    return jsonb_build_object('status', v_settlement.status);
  end if;
  update public.settlements set status = 'rejected', resolved_at = now(), reject_reason = v_reason where id = p_repayment;
  v_summary := v_actor.display_name || ' didn''t confirm ' || private.repayment_label(v_settlement)
    || coalesce('. Reason: ' || v_reason, '');
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'repayment_rejected', v_summary,
    p_snapshot => jsonb_build_object('repayment_id', p_repayment));
  perform private.notify_money(v_settlement.payer_id, 'repayment_rejected', v_summary, v_activity,
    jsonb_build_object('repayment_id', p_repayment));
  return jsonb_build_object('status', 'rejected');
end;
$$;

create or replace function public.cancel_repayment(p_actor uuid, p_repayment uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_settlement public.settlements;
begin
  v_actor := private.act_as_party(p_actor);
  v_settlement := private.household_settlement(v_actor.household_id, p_repayment);
  if v_settlement.payer_id <> v_actor.id then
    raise exception 'not_payer';
  end if;
  if v_settlement.status <> 'pending' then
    return jsonb_build_object('status', v_settlement.status);
  end if;
  update public.settlements set status = 'cancelled', resolved_at = now() where id = p_repayment;
  perform private.write_activity(v_actor.household_id, v_actor.id, 'repayment_cancelled',
    v_actor.display_name || ' withdrew ' || private.repayment_label(v_settlement),
    p_snapshot => jsonb_build_object('repayment_id', p_repayment));
  return jsonb_build_object('status', 'cancelled');
end;
$$;

create or replace function public.remind_repayment(p_actor uuid, p_repayment uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_settlement public.settlements;
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_party(p_actor);
  v_settlement := private.household_settlement(v_actor.household_id, p_repayment);
  if v_settlement.payer_id <> v_actor.id then
    raise exception 'not_payer';
  end if;
  if v_settlement.status <> 'pending' then
    return jsonb_build_object('status', v_settlement.status);
  end if;
  if v_settlement.last_reminded_at > now() - interval '1 day' then
    raise exception 'reminded_recently';
  end if;
  update public.settlements set last_reminded_at = now() where id = p_repayment;
  v_summary := v_actor.display_name || ' asked for confirmation of ' || private.repayment_label(v_settlement);
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'repayment_reminded', v_summary,
    p_snapshot => jsonb_build_object('repayment_id', p_repayment));
  perform private.notify_money(v_settlement.recipient_id, 'repayment_reminded', v_summary, v_activity,
    jsonb_build_object('repayment_id', p_repayment));
  return jsonb_build_object('status', 'reminded');
end;
$$;

create or replace function public.respond_dispute(p_actor uuid, p_dispute uuid, p_response text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_dispute public.disputes;
  v_expense public.expenses;
  v_response text;
  v_disputer public.members;
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_party(p_actor);
  v_dispute := private.household_dispute(v_actor.household_id, p_dispute);
  select * into v_expense from public.expenses where id = v_dispute.expense_id;
  if v_expense.payer_id <> v_actor.id then
    raise exception 'not_payer';
  end if;
  v_response := private.short_text(p_response, 'response_required');
  if v_dispute.status <> 'open' then
    raise exception 'dispute_closed';
  end if;
  update public.disputes set response = v_response, responded_at = now() where id = p_dispute;
  select * into v_disputer from public.members where id = v_dispute.member_id;
  v_summary := v_actor.display_name || ' answered ' || v_disputer.display_name || '''s Dispute of '
    || v_expense.description || ': ' || v_response;
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'dispute_responded', v_summary,
    p_snapshot => jsonb_build_object('dispute_id', p_dispute, 'expense_id', v_expense.id));
  perform private.notify_money(v_dispute.member_id, 'dispute_responded', v_summary, v_activity,
    jsonb_build_object('dispute_id', p_dispute, 'expense_id', v_expense.id));
end;
$$;

create or replace function private.close_dispute(p_actor uuid, p_dispute uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_dispute public.disputes;
  v_expense public.expenses;
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as_party(p_actor);
  v_dispute := private.household_dispute(v_actor.household_id, p_dispute);
  if v_dispute.member_id <> v_actor.id then
    raise exception 'not_disputer';
  end if;
  if v_dispute.status <> 'open' then
    return jsonb_build_object('status', v_dispute.status);
  end if;
  update public.disputes set status = p_status, resolved_at = now() where id = p_dispute;
  select * into v_expense from public.expenses where id = v_dispute.expense_id;
  v_summary := v_actor.display_name
    || case p_status when 'resolved' then ' marked their Dispute of ' || v_expense.description || ' resolved'
                     else ' withdrew their Dispute of ' || v_expense.description end;
  v_activity := private.write_activity(v_actor.household_id, v_actor.id,
    case p_status when 'resolved' then 'dispute_resolved' else 'dispute_withdrawn' end, v_summary,
    p_snapshot => jsonb_build_object('dispute_id', p_dispute, 'expense_id', v_expense.id));
  perform private.notify_money(v_expense.payer_id,
    case p_status when 'resolved' then 'dispute_resolved' else 'dispute_withdrawn' end, v_summary, v_activity,
    jsonb_build_object('dispute_id', p_dispute, 'expense_id', v_expense.id));
  return jsonb_build_object('status', p_status);
end;
$$;


-- ---------------------------------------------------------------------------
-- A departed Payer: reductions and reversals only
-- ---------------------------------------------------------------------------

-- The Payer reverses their expense: it stays on record and counts for
-- nothing (S4-T8). A departed Payer may reverse it only while every
-- participant who owes part of it is still open with them, so a reversal
-- never reopens a settled pair.
create or replace function public.reverse_expense(p_actor uuid, p_expense uuid, p_version integer, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_expense public.expenses;
  v_reason text := btrim(p_reason);
begin
  v_actor := private.act_as_party(p_actor);
  v_expense := private.payers_expense(v_actor, p_expense, p_version);
  if v_actor.left_at is not null and exists (
    select 1 from public.expense_shares s
    where s.expense_id = p_expense and s.member_id <> v_actor.id and s.amount_minor > 0
      and not private.pair_open(v_actor.household_id, v_actor.id, s.member_id)
  ) then
    raise exception 'not_allowed';
  end if;
  if v_reason is null or char_length(v_reason) not between 1 and 200 then
    raise exception 'reason_required';
  end if;
  perform private.supersede_expense_proposals(p_expense);
  update public.expenses set reversed_at = now(), reversal_reason = v_reason, version = version + 1, updated_at = now()
  where id = p_expense;
  insert into public.expense_revisions (household_id, expense_id, version, kind, reason, snapshot, actor_member_id)
  values (v_actor.household_id, p_expense, v_expense.version + 1, 'reversed', v_reason,
          private.expense_snapshot(p_expense), v_actor.id);
  perform private.write_activity(v_actor.household_id, v_actor.id, 'expense_reversed',
    v_actor.display_name || ' reversed ' || v_expense.description || ' ('
      || private.money_label(v_expense.currency, v_expense.total_minor) || '). Reason: ' || v_reason,
    p_snapshot => jsonb_build_object('expense_id', p_expense) || private.expense_snapshot(p_expense));
end;
$$;

-- A departed Payer lowers Shares of their expense. p_participants and
-- p_amounts give every current participant's new Share: the Payer's own
-- unchanged, the others never higher, and lower only for a counterparty
-- still open with them (not_a_reduction otherwise; nobody added or dropped).
-- The total becomes the new sum and the split exact; other fields stay.
-- Needs the version they saw and a reason. Works in an archived Household.
-- Each participant whose Share went down is told.
-- Returns {status: 'reduced', version} or {status: 'unchanged'}.
create function public.reduce_expense(
  p_actor uuid,
  p_expense uuid,
  p_version integer,
  p_participants uuid[],
  p_amounts bigint[],
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_expense public.expenses;
  v_reason text := btrim(p_reason);
  v_count integer := coalesce(cardinality(p_participants), 0);
  v_share record;
  v_new bigint;
  v_lowered uuid[] := '{}';
  v_shares jsonb := '[]'::jsonb;
  v_total bigint := 0;
  v_state jsonb;
  v_member uuid;
  v_label text;
begin
  v_actor := private.act_as_party(p_actor);
  if v_actor.left_at is null then
    -- Current Payers correct their expenses with edit_expense.
    raise exception 'not_allowed';
  end if;
  v_expense := private.payers_expense(v_actor, p_expense, p_version);
  if v_reason is null or char_length(v_reason) not between 1 and 200 then
    raise exception 'reason_required';
  end if;
  if v_count = 0 or coalesce(cardinality(p_amounts), 0) <> v_count
     or v_count <> (select count(distinct x) from unnest(p_participants) x)
     or exists (select 1 from unnest(p_amounts) a where a is null or a < 0) then
    raise exception 'invalid_share';
  end if;
  if v_count <> (select count(*) from public.expense_shares where expense_id = p_expense)
     or exists (
       select 1 from unnest(p_participants) x
       where not exists (select 1 from public.expense_shares s where s.expense_id = p_expense and s.member_id = x)
     ) then
    raise exception 'not_a_reduction';
  end if;

  for v_share in
    select s.member_id, s.amount_minor from public.expense_shares s where s.expense_id = p_expense order by s.position
  loop
    v_new := p_amounts[array_position(p_participants, v_share.member_id)];
    if v_share.member_id = v_actor.id then
      if v_new <> v_share.amount_minor then
        raise exception 'not_a_reduction';
      end if;
    elsif v_new > v_share.amount_minor then
      raise exception 'not_a_reduction';
    elsif v_new < v_share.amount_minor then
      if not private.pair_open(v_actor.household_id, v_actor.id, v_share.member_id) then
        raise exception 'not_a_reduction';
      end if;
      v_lowered := v_lowered || v_share.member_id;
    end if;
    v_shares := v_shares || jsonb_build_array(jsonb_build_object('member_id', v_share.member_id, 'amount', v_new));
    v_total := v_total + v_new;
  end loop;
  if cardinality(v_lowered) = 0 then
    return jsonb_build_object('status', 'unchanged');
  end if;
  if v_total <= 0 then
    -- Nothing left to share: that's a reversal.
    raise exception 'invalid_amount';
  end if;

  v_state := private.expense_snapshot(p_expense)
    || jsonb_build_object('total', v_total, 'split', 'exact', 'shares', v_shares);
  perform private.supersede_expense_proposals(p_expense);
  -- An archived Household pauses expense edits; this one only lowers debts.
  perform set_config('chore_swap.archive_bypass', 'on', true);
  perform private.apply_expense(v_actor.household_id, p_expense, v_actor, v_expense.currency, v_state, v_reason);
  perform set_config('chore_swap.archive_bypass', 'off', true);

  foreach v_member in array v_lowered loop
    v_label := private.money_label(v_expense.currency,
      p_amounts[array_position(p_participants, v_member)]);
    perform private.notify_money(v_member, 'expense_edited',
      v_actor.display_name || ' lowered your Share of ' || v_expense.description || ' to ' || v_label
        || '. Reason: ' || v_reason,
      null, jsonb_build_object('expense_id', p_expense));
  end loop;
  return jsonb_build_object('status', 'reduced', 'version', v_expense.version + 1);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on function public.expense_disputed(uuid) from public, anon;
grant execute on function public.expense_disputed(uuid) to authenticated;
revoke execute on function public.former_member(uuid) from public, anon;
grant execute on function public.former_member(uuid) to authenticated;
revoke execute on function public.former_sees_pair(uuid, uuid, uuid) from public, anon;
grant execute on function public.former_sees_pair(uuid, uuid, uuid) to authenticated;
revoke execute on function public.former_sees_share(uuid, uuid, uuid) from public, anon;
grant execute on function public.former_sees_share(uuid, uuid, uuid) to authenticated;
revoke execute on function public.former_sees_expense(uuid, uuid) from public, anon;
grant execute on function public.former_sees_expense(uuid, uuid) to authenticated;
revoke execute on function public.former_sees_dispute(uuid, uuid, uuid) from public, anon;
grant execute on function public.former_sees_dispute(uuid, uuid, uuid) to authenticated;
revoke execute on function public.former_households() from public, anon;
grant execute on function public.former_households() to authenticated;
revoke execute on function public.former_household(uuid) from public, anon;
grant execute on function public.former_household(uuid) to authenticated;
revoke execute on function public.reduce_expense(uuid, uuid, integer, uuid[], bigint[], text) from public, anon;
grant execute on function public.reduce_expense(uuid, uuid, integer, uuid[], bigint[], text) to authenticated;
-- Replaced above; grants restated.
revoke execute on function public.reverse_expense(uuid, uuid, integer, text) from public, anon;
grant execute on function public.reverse_expense(uuid, uuid, integer, text) to authenticated;
revoke execute on function public.record_repayment(uuid, uuid, bigint, text) from public, anon;
grant execute on function public.record_repayment(uuid, uuid, bigint, text) to authenticated;
revoke execute on function public.confirm_repayment(uuid, uuid) from public, anon;
grant execute on function public.confirm_repayment(uuid, uuid) to authenticated;
revoke execute on function public.reject_repayment(uuid, uuid, text) from public, anon;
grant execute on function public.reject_repayment(uuid, uuid, text) to authenticated;
revoke execute on function public.cancel_repayment(uuid, uuid) from public, anon;
grant execute on function public.cancel_repayment(uuid, uuid) to authenticated;
revoke execute on function public.remind_repayment(uuid, uuid) from public, anon;
grant execute on function public.remind_repayment(uuid, uuid) to authenticated;
revoke execute on function public.respond_dispute(uuid, uuid, text) from public, anon;
grant execute on function public.respond_dispute(uuid, uuid, text) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
