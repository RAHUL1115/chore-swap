-- Spec 4, S4-T9: Repayments (Settlements) and Disputes (stories 27–29).
-- * A repayment is recorded by the Member who paid it, pending until the
--   recipient confirms or rejects it. Only a confirmed one (a Settlement)
--   counts, once, in the ledger, flowing the other way from the debt. It is
--   not spending: no expense, no Share.
-- * A pending repayment can't be more than the payer's actionable (undisputed)
--   debt to the recipient less their other pending ones (exceeds_balance), nor
--   repeat the amount of one already pending between the two
--   (duplicate_repayment). Both are checked under the Household lock, so
--   concurrent attempts serialise. Partial repayments are separate repayments.
-- * Confirming is allowed even if the debt shrank since (the money was
--   received): the result shows as a credit. The payer may cancel a pending
--   repayment and remind the recipient (at most once a day); a reminder
--   never changes it.
-- * A Dispute is a participant's objection, with a reason, to a Shared
--   expense. While any Dispute on it is open, the whole expense is disputed:
--   shown, but out of the actionable balance and of repayment claims. The
--   Payer responds (or corrects the expense with edit_expense); only the
--   disputer closes it, as resolved or withdrawn. Reversing the expense voids
--   its open Disputes (kept on record, not counted as the disputer's consent).
-- * Archive and Former Member rules are left to S4-T4 and S4-T10.
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions: repayments and Disputes").

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.settlements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  -- Who paid the money back, and to whom.
  payer_id uuid not null,
  recipient_id uuid not null,
  currency text not null references public.currencies (code),
  amount_minor bigint not null check (amount_minor > 0),
  note text check (note is null or (char_length(note) between 1 and 200 and note = btrim(note))),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected', 'cancelled')),
  reject_reason text check (reject_reason is null or char_length(reject_reason) between 1 and 200),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  last_reminded_at timestamptz,
  constraint settlements_household_id_id unique (household_id, id),
  constraint settlements_not_self check (payer_id <> recipient_id),
  constraint settlements_resolved check ((status = 'pending') = (resolved_at is null)),
  constraint settlements_payer_fk foreign key (household_id, payer_id)
    references public.members (household_id, id) deferrable initially deferred,
  constraint settlements_recipient_fk foreign key (household_id, recipient_id)
    references public.members (household_id, id) deferrable initially deferred
);
create index settlements_household_idx on public.settlements (household_id, created_at desc);
-- Open obligations: pending claims are read under the lock on every new claim.
create index settlements_pending_idx on public.settlements (household_id, payer_id, recipient_id) where status = 'pending';
create index settlements_confirmed_idx on public.settlements (household_id) where status = 'confirmed';

create table public.disputes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  expense_id uuid not null,
  -- The disputing participant.
  member_id uuid not null,
  reason text not null check (char_length(reason) between 1 and 200 and reason = btrim(reason)),
  -- The expense's version when the Dispute was opened (later versions are corrections).
  expense_version integer not null,
  -- The Payer's latest response.
  response text check (response is null or char_length(response) between 1 and 200),
  responded_at timestamptz,
  status text not null default 'open' check (status in ('open', 'resolved', 'withdrawn', 'voided')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint disputes_household_id_id unique (household_id, id),
  constraint disputes_resolved check ((status = 'open') = (resolved_at is null)),
  constraint disputes_expense_fk foreign key (household_id, expense_id)
    references public.expenses (household_id, id) on delete cascade,
  constraint disputes_member_fk foreign key (household_id, member_id)
    references public.members (household_id, id) deferrable initially deferred
);
create unique index disputes_one_open on public.disputes (expense_id, member_id) where status = 'open';
create index disputes_open_idx on public.disputes (household_id, expense_id) where status = 'open';
create index disputes_household_idx on public.disputes (household_id, created_at desc);

-- Current Members read every repayment and Dispute. Former Members' limited
-- view (S4-T10, ADR 0002) adds its own narrow policies.
alter table public.settlements enable row level security;
alter table public.disputes enable row level security;
create policy settlements_select on public.settlements
  for select to authenticated using (public.can_see_household(household_id));
create policy disputes_select on public.disputes
  for select to authenticated using (public.can_see_household(household_id));
revoke all on public.settlements, public.disputes from anon, authenticated;
grant select on public.settlements, public.disputes to authenticated;

-- Who owes whom, one row per source item: each Share of a live expense that
-- isn't the Payer's own (disputed while any Dispute on the expense is open),
-- and each confirmed Settlement, which flows the other way: the recipient
-- "owes" the payer the amount repaid.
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
  exists (select 1 from public.disputes d where d.expense_id = e.id and d.status = 'open') as disputed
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

insert into public.activity_kinds (kind) values
  ('repayment_recorded'), ('repayment_confirmed'), ('repayment_rejected'), ('repayment_cancelled'),
  ('repayment_reminded'), ('dispute_opened'), ('dispute_responded'), ('dispute_resolved'), ('dispute_withdrawn')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- What p_payer actionably owes p_recipient now (undisputed items, confirmed
-- Settlements netted in), less their pending repayments to them. Never
-- negative. Callers hold the Household lock.
create function private.repayable(p_household uuid, p_payer uuid, p_recipient uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0,
    coalesce((
      select sum(case when l.debtor_id = p_payer then l.amount_minor else -l.amount_minor end)
      from public.ledger_entries l
      where l.household_id = p_household and not l.disputed
        and ((l.debtor_id = p_payer and l.creditor_id = p_recipient)
          or (l.debtor_id = p_recipient and l.creditor_id = p_payer))
    ), 0)
    - coalesce((
      select sum(st.amount_minor) from public.settlements st
      where st.household_id = p_household and st.payer_id = p_payer and st.recipient_id = p_recipient
        and st.status = 'pending'
    ), 0))::bigint;
$$;

-- Notifies a Member who has an Account (a Former Member too: their
-- notifications stay theirs). Demo members have none.
create function private.notify_money(p_member uuid, p_kind text, p_summary text, p_activity bigint, p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members;
begin
  select * into v_member from public.members where id = p_member;
  if v_member.account_id is not null then
    perform private.notify(v_member.household_id, v_member.account_id, p_kind, p_summary, p_activity, p_data);
  end if;
end;
$$;

-- "Maya's repayment of ₹40.00 to Rahul"
create function private.repayment_label(p_settlement public.settlements)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select payer.display_name || '''s repayment of '
    || private.money_label(p_settlement.currency, p_settlement.amount_minor) || ' to ' || recipient.display_name
  from public.members payer, public.members recipient
  where payer.id = p_settlement.payer_id and recipient.id = p_settlement.recipient_id;
$$;

-- The Household's repayment p_settlement, or repayment_not_found.
create function private.household_settlement(p_household uuid, p_settlement uuid)
returns public.settlements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settlement public.settlements;
begin
  select * into v_settlement from public.settlements where id = p_settlement and household_id = p_household;
  if not found then
    raise exception 'repayment_not_found';
  end if;
  return v_settlement;
end;
$$;

-- The Household's Dispute p_dispute, or dispute_not_found.
create function private.household_dispute(p_household uuid, p_dispute uuid)
returns public.disputes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dispute public.disputes;
begin
  select * into v_dispute from public.disputes where id = p_dispute and household_id = p_household;
  if not found then
    raise exception 'dispute_not_found';
  end if;
  return v_dispute;
end;
$$;

-- A 1–200 character text, trimmed, or the given error.
create function private.short_text(p_text text, p_error text)
returns text
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  v_text text := btrim(p_text);
begin
  if v_text is null or char_length(v_text) not between 1 and 200 then
    raise exception '%', p_error;
  end if;
  return v_text;
end;
$$;

-- ---------------------------------------------------------------------------
-- Repayments
-- ---------------------------------------------------------------------------

-- The acting Member records repaying p_recipient p_amount minor units, with an
-- optional note ("bank transfer"). Pending until the recipient confirms.
-- Returns the repayment id.
create function public.record_repayment(p_actor uuid, p_recipient uuid, p_amount bigint, p_note text default null)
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
  v_actor := private.act_as(p_actor);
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

-- The recipient confirms they received a pending repayment: it becomes a
-- Settlement and counts in the balance, once. Returns {status}: 'confirmed',
-- or the repayment's final status if it is no longer pending.
create function public.confirm_repayment(p_actor uuid, p_repayment uuid)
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
  v_actor := private.act_as(p_actor);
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

-- The recipient says a pending repayment didn't arrive, optionally why.
-- Returns {status}: 'rejected', or the final status if no longer pending.
create function public.reject_repayment(p_actor uuid, p_repayment uuid, p_reason text default null)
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
  v_actor := private.act_as(p_actor);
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

-- The payer withdraws their pending repayment. Returns {status}: 'cancelled',
-- or the final status if no longer pending.
create function public.cancel_repayment(p_actor uuid, p_repayment uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_settlement public.settlements;
begin
  v_actor := private.act_as(p_actor);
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

-- The payer reminds the recipient to confirm a pending repayment, at most
-- once a day (reminded_recently). It changes nothing else. Returns {status}:
-- 'reminded', or the final status if no longer pending.
create function public.remind_repayment(p_actor uuid, p_repayment uuid)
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
  v_actor := private.act_as(p_actor);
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

-- ---------------------------------------------------------------------------
-- Disputes
-- ---------------------------------------------------------------------------

-- A participant (not the Payer) with a Share in a live expense objects to it.
-- Returns the Dispute id.
create function public.open_dispute(p_actor uuid, p_expense uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_expense public.expenses;
  v_reason text;
  v_id uuid;
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as(p_actor);
  select * into v_expense from public.expenses where id = p_expense and household_id = v_actor.household_id;
  if not found then
    raise exception 'expense_not_found';
  end if;
  if v_expense.reversed_at is not null then
    raise exception 'expense_reversed';
  end if;
  if v_expense.payer_id = v_actor.id or not exists (
    select 1 from public.expense_shares where expense_id = p_expense and member_id = v_actor.id and amount_minor > 0
  ) then
    raise exception 'not_participant';
  end if;
  v_reason := private.short_text(p_reason, 'reason_required');
  if exists (select 1 from public.disputes where expense_id = p_expense and member_id = v_actor.id and status = 'open') then
    raise exception 'already_disputed';
  end if;

  insert into public.disputes (household_id, expense_id, member_id, reason, expense_version)
  values (v_actor.household_id, p_expense, v_actor.id, v_reason, v_expense.version)
  returning id into v_id;
  v_summary := v_actor.display_name || ' disputed ' || v_expense.description || ' ('
    || private.money_label(v_expense.currency, v_expense.total_minor) || '). Reason: ' || v_reason;
  v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'dispute_opened', v_summary,
    p_snapshot => jsonb_build_object('dispute_id', v_id, 'expense_id', p_expense));
  perform private.notify_money(v_expense.payer_id, 'dispute_opened', v_summary, v_activity,
    jsonb_build_object('dispute_id', v_id, 'expense_id', p_expense));
  return v_id;
end;
$$;

-- The expense's Payer answers an open Dispute (a later answer replaces the
-- earlier one). The Dispute stays open: only the disputer closes it.
create function public.respond_dispute(p_actor uuid, p_dispute uuid, p_response text)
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
  v_actor := private.act_as(p_actor);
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

-- The disputer closes their open Dispute: p_status 'resolved' (satisfied) or
-- 'withdrawn'. Returns {status}: the new status, or the final one if closed.
create function private.close_dispute(p_actor uuid, p_dispute uuid, p_status text)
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
  v_actor := private.act_as(p_actor);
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

create function public.resolve_dispute(p_actor uuid, p_dispute uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.close_dispute(p_actor, p_dispute, 'resolved');
$$;

create function public.withdraw_dispute(p_actor uuid, p_dispute uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.close_dispute(p_actor, p_dispute, 'withdrawn');
$$;

-- Reversing an expense voids its open Disputes: nothing is left to dispute,
-- but it isn't the disputer's resolution either.
create function private.void_disputes_on_reversal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.disputes set status = 'voided', resolved_at = now()
  where expense_id = new.id and status = 'open';
  return new;
end;
$$;

create trigger expenses_void_disputes
  after update of reversed_at on public.expenses
  for each row
  when (old.reversed_at is null and new.reversed_at is not null)
  execute function private.void_disputes_on_reversal();

-- ---------------------------------------------------------------------------
-- Privileges and Realtime
-- ---------------------------------------------------------------------------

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
revoke execute on function public.open_dispute(uuid, uuid, text) from public, anon;
grant execute on function public.open_dispute(uuid, uuid, text) to authenticated;
revoke execute on function public.respond_dispute(uuid, uuid, text) from public, anon;
grant execute on function public.respond_dispute(uuid, uuid, text) to authenticated;
revoke execute on function public.resolve_dispute(uuid, uuid) from public, anon;
grant execute on function public.resolve_dispute(uuid, uuid) to authenticated;
revoke execute on function public.withdraw_dispute(uuid, uuid) from public, anon;
grant execute on function public.withdraw_dispute(uuid, uuid) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

-- The money screen's own channel listens to these.
alter publication supabase_realtime add table public.settlements, public.disputes;
