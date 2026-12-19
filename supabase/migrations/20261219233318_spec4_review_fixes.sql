-- Spec 4 (#28): fixes from the Spec 4 review.
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions: review fixes").
--
-- * Expense consent: a pending proposal goes stale as soon as one of its
--   participants leaves, so a rejoined Member never inherits a debt they
--   didn't agree to.
-- * Corrections may keep or lower a Former Member's existing Share, never
--   raise it or add a Former Member (former_share_raised, invalid_participant).
-- * The expense's currency: record_expense takes the currency the form showed
--   and refuses a mismatch under the Household lock (currency_changed).
-- * public.expense_disputed answers only for expenses the caller can read;
--   balances inside the database use private.ledger_entries instead.
-- * Rotations: schedule_rotations leaves the Realtime publication, because
--   Realtime sends DELETE events (old primary key: Schedule and Member) to
--   every subscriber without row-level security. Screens refresh from the
--   schedules and members changes that accompany every Rotation change.
-- * Former Members: reduce_expense takes only the Shares being lowered (the
--   rest keep theirs); a departed Payer reverses only while someone else still
--   owes them on it and is open; their open Dispute keeps the expense readable;
--   public.money_signals tells their Account to refresh whenever something they
--   are part of changes (RLS-protected, so it reaches nobody else).
-- * Restoring a deleted Chore never brings back a Former Member as Assignee.
-- * The first time zone is chosen with set_household_time_zone; a vote needs
--   one already set (time_zone_not_set).
-- * restore_household checks the requested Household itself, and
--   restorable_households lists all of them.

-- ---------------------------------------------------------------------------
-- Expense consent goes stale on a participant's departure
-- ---------------------------------------------------------------------------

-- Runs in the departure transaction (private.end_membership sets left_at).
-- The Payer's own proposals are withdrawn by end_membership itself.
create function private.stale_expense_proposals_on_departure()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.expense_proposals p set status = 'stale', resolved_at = now()
  where p.household_id = new.household_id and p.status = 'pending' and p.payer_id <> new.id
    and exists (
      select 1 from jsonb_array_elements(p.proposal->'shares') s where (s->>'member_id')::uuid = new.id
    );
  return new;
end;
$$;

create trigger members_stale_expense_proposals
  after update of left_at on public.members
  for each row when (old.left_at is null and new.left_at is not null)
  execute function private.stale_expense_proposals_on_departure();

-- ---------------------------------------------------------------------------
-- Shares: a correction may keep or lower a Former Member's Share
-- ---------------------------------------------------------------------------

-- As build_shares, but for a correction of p_expense: a Former Member who
-- already has a Share in it may stay, at their Share or lower
-- (former_share_raised otherwise). Nobody else who has left may be added.
create function private.build_shares(
  p_household uuid, p_total bigint, p_split text, p_participants uuid[], p_amounts bigint[], p_expense uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count integer := coalesce(cardinality(p_participants), 0);
  v_shares jsonb;
begin
  if p_split is null or p_split not in ('equal', 'exact') then
    raise exception 'invalid_split';
  end if;
  if v_count = 0 or v_count <> (select count(distinct x) from unnest(p_participants) x)
     or v_count <> (
       select count(*) from public.members m
       where m.household_id = p_household and m.id = any (p_participants)
         and (m.left_at is null or exists (
           select 1 from public.expense_shares es where es.expense_id = p_expense and es.member_id = m.id
         ))
     ) then
    raise exception 'invalid_participant';
  end if;

  if p_split = 'exact' then
    if coalesce(cardinality(p_amounts), 0) <> v_count or exists (select 1 from unnest(p_amounts) a where a is null or a < 0) then
      raise exception 'invalid_share';
    end if;
    if (select sum(a) from unnest(p_amounts) a) <> p_total then
      raise exception 'shares_mismatch';
    end if;
  end if;

  select jsonb_agg(jsonb_build_object('member_id', o.id, 'amount', o.amount) order by o.rn)
  into v_shares
  from (
    select m.id, row_number() over (order by m.created_at, m.colour, m.id) as rn,
      case when p_split = 'equal'
        then p_total / v_count
             + case when row_number() over (order by m.created_at, m.colour, m.id) <= p_total % v_count then 1 else 0 end
        else p_amounts[array_position(p_participants, m.id)]
      end as amount
    from public.members m
    where m.household_id = p_household and m.id = any (p_participants)
  ) o;

  if exists (
    select 1 from jsonb_array_elements(v_shares) s
    join public.members m on m.id = (s->>'member_id')::uuid
    join public.expense_shares es on es.expense_id = p_expense and es.member_id = m.id
    where m.left_at is not null and (s->>'amount')::bigint > es.amount_minor
  ) then
    raise exception 'former_share_raised';
  end if;
  return v_shares;
end;
$$;

-- The original: new expenses take current Members only.
create or replace function private.build_shares(
  p_household uuid, p_total bigint, p_split text, p_participants uuid[], p_amounts bigint[]
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.build_shares(p_household, p_total, p_split, p_participants, p_amounts, null::uuid);
$$;

-- S4-T8's edit_expense, unchanged except that a Former Member's existing
-- Share may be kept or lowered.
create or replace function public.edit_expense(
  p_actor uuid,
  p_expense uuid,
  p_version integer,
  p_total bigint,
  p_category text,
  p_description text,
  p_spent_on date,
  p_split text,
  p_participants uuid[],
  p_amounts bigint[],
  p_today date,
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
  v_state jsonb;
  v_needed jsonb;
begin
  v_actor := private.act_as(p_actor);
  v_expense := private.payers_expense(v_actor, p_expense, p_version);
  if v_reason is null or char_length(v_reason) not between 1 and 200 then
    raise exception 'reason_required';
  end if;
  v_state := jsonb_build_object(
    'total', p_total, 'currency', v_expense.currency, 'category', p_category,
    'description', private.check_expense_fields(p_total, p_category, p_description, p_spent_on, p_today),
    'spent_on', p_spent_on, 'split', p_split,
    'shares', private.build_shares(v_actor.household_id, p_total, p_split, p_participants, p_amounts, p_expense));
  if v_state = private.expense_snapshot(p_expense) then
    return jsonb_build_object('status', 'unchanged');
  end if;

  perform private.supersede_expense_proposals(p_expense);
  v_needed := private.consent_needed(v_expense, v_state->'shares', p_spent_on);
  if jsonb_array_length(v_needed) > 0 then
    return jsonb_build_object('status', 'awaiting_consent',
      'proposal_id', private.open_expense_proposal(v_actor, p_expense, v_expense.version, v_expense.currency, v_state, v_reason, v_needed));
  end if;
  perform private.apply_expense(v_actor.household_id, p_expense, v_actor, v_expense.currency, v_state, v_reason);
  return jsonb_build_object('status', 'edited', 'version', v_expense.version + 1);
end;
$$;

-- S4-T8's respond_expense_proposal, unchanged except the staleness check: a
-- Former Member's kept (not raised) Share of the expense no longer makes it
-- stale. Departures after the proposal was opened already made it stale.
create or replace function public.respond_expense_proposal(p_actor uuid, p_proposal uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_proposal public.expense_proposals;
  v_consent public.expense_consents;
  v_payer public.members;
  v_expense public.expenses;
  v_summary text;
  v_activity bigint;
begin
  v_actor := private.act_as(p_actor);
  select * into v_consent from public.expense_consents where proposal_id = p_proposal and member_id = v_actor.id;
  select * into v_proposal from public.expense_proposals where id = p_proposal and household_id = v_actor.household_id;
  if v_consent.proposal_id is null or v_proposal.id is null then
    raise exception 'proposal_not_found';
  end if;
  if v_proposal.status <> 'pending' then
    return jsonb_build_object('status', v_proposal.status);
  end if;
  if v_consent.decision is not null then
    return jsonb_build_object('status', 'waiting');
  end if;
  select * into v_payer from public.members where id = v_proposal.payer_id;

  update public.expense_consents set decision = case when p_accept then 'accepted' else 'declined' end, decided_at = now()
  where proposal_id = p_proposal and member_id = v_actor.id;

  if not p_accept then
    update public.expense_proposals set status = 'declined', resolved_at = now() where id = p_proposal;
    v_summary := v_actor.display_name || ' declined to share ' || (v_proposal.proposal->>'description');
    v_activity := private.write_activity(v_actor.household_id, v_actor.id, 'expense_consent_declined', v_summary,
      p_snapshot => jsonb_build_object('proposal_id', p_proposal, 'expense_id', v_proposal.expense_id));
    if v_payer.account_id is not null and v_payer.left_at is null then
      perform private.notify(v_actor.household_id, v_payer.account_id, 'expense_consent_declined', v_summary, v_activity,
        jsonb_build_object('proposal_id', p_proposal));
    end if;
    return jsonb_build_object('status', 'declined');
  end if;

  perform private.write_activity(v_actor.household_id, v_actor.id, 'expense_consent_given',
    v_actor.display_name || ' agreed to share ' || (v_proposal.proposal->>'description'),
    p_snapshot => jsonb_build_object('proposal_id', p_proposal, 'expense_id', v_proposal.expense_id));
  if exists (select 1 from public.expense_consents where proposal_id = p_proposal and decision is distinct from 'accepted') then
    return jsonb_build_object('status', 'waiting');
  end if;

  -- Everyone agreed: apply it if nothing has moved underneath.
  if v_proposal.expense_id is not null then
    select * into v_expense from public.expenses where id = v_proposal.expense_id;
  end if;
  if v_payer.left_at is not null
     or (v_proposal.expense_id is not null
         and (v_expense.reversed_at is not null or v_expense.version <> v_proposal.base_version))
     or exists (
       select 1 from jsonb_array_elements(v_proposal.proposal->'shares') s
       join public.members m on m.id = (s->>'member_id')::uuid
       where m.left_at is not null
         and (s->>'amount')::bigint > coalesce((
           select es.amount_minor from public.expense_shares es
           where es.expense_id = v_proposal.expense_id and es.member_id = m.id
         ), -1)
     ) then
    update public.expense_proposals set status = 'stale', resolved_at = now() where id = p_proposal;
    return jsonb_build_object('status', 'stale');
  end if;

  update public.expense_proposals set status = 'applied', resolved_at = now() where id = p_proposal;
  return jsonb_build_object('status', 'applied', 'expense_id',
    private.apply_expense(v_actor.household_id, v_proposal.expense_id, v_payer, v_proposal.currency,
      v_proposal.proposal, v_proposal.reason));
end;
$$;

-- ---------------------------------------------------------------------------
-- The expense's currency
-- ---------------------------------------------------------------------------

-- S4-T8's record_expense, now with p_currency: the currency the Payer saw.
-- currency_changed when the Household's currency is different by now.
drop function public.record_expense(uuid, bigint, text, text, date, date, text, uuid[], bigint[]);
create function public.record_expense(
  p_actor uuid,
  p_total bigint,
  p_category text,
  p_description text,
  p_spent_on date,
  p_today date,
  p_split text,
  p_participants uuid[],
  p_currency text,
  p_amounts bigint[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_currency text;
  v_state jsonb;
  v_needed jsonb;
  v_none public.expenses;
begin
  v_actor := private.act_as(p_actor);
  select currency into v_currency from public.households where id = v_actor.household_id;
  if p_currency is distinct from v_currency then
    raise exception 'currency_changed';
  end if;
  v_state := jsonb_build_object(
    'total', p_total, 'category', p_category,
    'description', private.check_expense_fields(p_total, p_category, p_description, p_spent_on, p_today),
    'spent_on', p_spent_on, 'split', p_split,
    'shares', private.build_shares(v_actor.household_id, p_total, p_split, p_participants, p_amounts));
  v_state := v_state || jsonb_build_object('currency', v_currency);

  v_needed := private.consent_needed(v_none, v_state->'shares', p_spent_on);
  if jsonb_array_length(v_needed) > 0 then
    return jsonb_build_object('status', 'awaiting_consent',
      'proposal_id', private.open_expense_proposal(v_actor, null, null, v_currency, v_state, null, v_needed));
  end if;
  return jsonb_build_object('status', 'recorded',
    'expense_id', private.apply_expense(v_actor.household_id, null, v_actor, v_currency, v_state, null));
end;
$$;

-- ---------------------------------------------------------------------------
-- Balances inside the database; Dispute status for readers only
-- ---------------------------------------------------------------------------

create function private.expense_disputed(p_expense uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.disputes d where d.expense_id = p_expense and d.status = 'open');
$$;

-- Every ledger row, for functions that compute balances (owner's rights, no
-- row-level security). Same columns as public.ledger_entries.
create view private.ledger_entries as
select
  e.household_id,
  'expense'::text as source,
  e.id as source_id,
  s.member_id as debtor_id,
  e.payer_id as creditor_id,
  s.amount_minor,
  e.spent_on as occurred_on,
  e.currency,
  private.expense_disputed(e.id) as disputed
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
revoke all on private.ledger_entries from public, anon, authenticated;

create or replace function private.pair_open(p_household uuid, p_a uuid, p_b uuid)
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
      select 1 from private.ledger_entries l
      where l.household_id = p_household and l.disputed
        and ((l.debtor_id = p_a and l.creditor_id = p_b) or (l.debtor_id = p_b and l.creditor_id = p_a))
    )
    or coalesce((
      select sum(case when l.debtor_id = p_a then l.amount_minor else -l.amount_minor end)
      from private.ledger_entries l
      where l.household_id = p_household and not l.disputed
        and ((l.debtor_id = p_a and l.creditor_id = p_b) or (l.debtor_id = p_b and l.creditor_id = p_a))
    ), 0) <> 0
  );
$$;

create or replace function private.repayable(p_household uuid, p_payer uuid, p_recipient uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0,
    coalesce((
      select sum(case when l.debtor_id = p_payer then l.amount_minor else -l.amount_minor end)
      from private.ledger_entries l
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

-- An expense behind an open pair of the caller's Former Member, or one with
-- an open Dispute they are a party to (disputer or Payer), even after a
-- correction removed their Share: the Dispute's evidence and controls.
create or replace function public.former_sees_expense(p_household uuid, p_expense uuid)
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
  return exists (
    select 1 from public.disputes d
    where d.expense_id = p_expense and d.status = 'open' and (d.member_id = v_me or v_payer = v_me)
  ) or exists (
    select 1 from public.expense_shares s
    where s.expense_id = p_expense and s.household_id = p_household and s.amount_minor > 0
      and (s.member_id = v_me or v_payer = v_me)
      and public.former_sees_share(p_household, p_expense, s.member_id)
  );
end;
$$;

-- Whether an open Dispute holds the expense out of actionable balances, for
-- an expense the caller can read (a current Member, or a Former Member's
-- open item); false for anything else.
create or replace function public.expense_disputed(p_expense uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.expenses e
    where e.id = p_expense
      and (public.can_see_household(e.household_id) or public.former_sees_expense(e.household_id, e.id))
  ) and private.expense_disputed(p_expense);
$$;

-- ---------------------------------------------------------------------------
-- Former Members: sparse reductions, reversals, live refresh
-- ---------------------------------------------------------------------------

-- A departed Payer lowers Shares of their expense. p_participants and
-- p_amounts give the new Share of each participant being changed; everyone
-- else keeps theirs (the Payer can't read settled counterparties' Shares).
-- The Payer's own Share can't change, no Share goes up, and only a
-- counterparty still open with them goes down (not_a_reduction otherwise;
-- nobody added). The total becomes the new sum and the split exact; other
-- fields stay. Needs the version they saw and a reason. Works in an archived
-- Household. Each participant whose Share went down is told.
-- Returns {status: 'reduced', version} or {status: 'unchanged'}.
create or replace function public.reduce_expense(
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
  if exists (
    select 1 from unnest(p_participants) x
    where not exists (select 1 from public.expense_shares s where s.expense_id = p_expense and s.member_id = x)
  ) then
    raise exception 'not_a_reduction';
  end if;

  for v_share in
    select s.member_id, s.amount_minor from public.expense_shares s where s.expense_id = p_expense order by s.position
  loop
    v_new := coalesce(p_amounts[array_position(p_participants, v_share.member_id)], v_share.amount_minor);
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

-- The Payer reverses their expense: it stays on record and counts for
-- nothing (S4-T8). A departed Payer may reverse it only while someone else
-- owes part of it and every such participant is still open with them, so a
-- reversal never reopens a settled pair or acts after access should have ended.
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
  if v_actor.left_at is not null and (
    not exists (
      select 1 from public.expense_shares s
      where s.expense_id = p_expense and s.member_id <> v_actor.id and s.amount_minor > 0
    )
    or exists (
      select 1 from public.expense_shares s
      where s.expense_id = p_expense and s.member_id <> v_actor.id and s.amount_minor > 0
        and not private.pair_open(v_actor.household_id, v_actor.id, s.member_id)
    )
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

-- One row per (Account, Household): touched whenever something a Former
-- Member of that Household is part of changes (an expense they pay or share,
-- its Disputes, a repayment they're in). Their settle-up view listens to it
-- and re-reads, even when the change itself became unreadable to them.
-- Readable only by that Account, so Realtime sends it to nobody else; the
-- surrogate key means even a DELETE event identifies no one.
create table public.money_signals (
  id bigint generated always as identity primary key,
  account_id uuid not null references auth.users (id) on delete cascade,
  household_id uuid not null,
  signalled_at timestamptz not null default now(),
  constraint money_signals_one unique (account_id, household_id)
);
alter table public.money_signals enable row level security;
create policy money_signals_select on public.money_signals
  for select to authenticated using (account_id = (select auth.uid()));
revoke all on public.money_signals from anon, authenticated;
grant select on public.money_signals to authenticated;

-- Touches the signal of each Former Member (with an Account) among p_members.
create function private.signal_former_members(p_members uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.money_signals (account_id, household_id)
  select m.account_id, m.household_id from public.members m
  where m.id = any (p_members) and m.left_at is not null and m.account_id is not null
  on conflict (account_id, household_id) do update set signalled_at = now();
$$;

create function private.signal_money_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  v_expense uuid;
begin
  if tg_table_name = 'settlements' then
    perform private.signal_former_members(array[(v_row->>'payer_id')::uuid, (v_row->>'recipient_id')::uuid]);
    return null;
  end if;
  v_expense := case when tg_table_name = 'expenses' then (v_row->>'id')::uuid else (v_row->>'expense_id')::uuid end;
  perform private.signal_former_members(
    array(select e.payer_id from public.expenses e where e.id = v_expense
          union select s.member_id from public.expense_shares s where s.expense_id = v_expense)
    || case when tg_table_name in ('expense_shares', 'disputes') then array[(v_row->>'member_id')::uuid] else '{}'::uuid[] end);
  return null;
end;
$$;

create trigger expenses_signal_former
  after insert or update on public.expenses
  for each row execute function private.signal_money_change();
create trigger expense_shares_signal_former
  after insert or update or delete on public.expense_shares
  for each row execute function private.signal_money_change();
create trigger disputes_signal_former
  after insert or update on public.disputes
  for each row execute function private.signal_money_change();
create trigger settlements_signal_former
  after insert or update on public.settlements
  for each row execute function private.signal_money_change();

-- ---------------------------------------------------------------------------
-- Restoring a Chore whose Assignee has left
-- ---------------------------------------------------------------------------

-- Spec 1's restore_chore, unchanged except that an unfinished Chore whose
-- Assignee is a Former Member comes back Unassigned (departure unassigns only
-- Chores that aren't deleted).
create or replace function public.restore_chore(p_actor uuid, p_chore uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members := private.act_as(p_actor);
  v_before public.chores;
  v_after public.chores;
begin
  -- Not household_chore: that helper refuses deleted Chores.
  select * into v_before from public.chores
  where id = p_chore and household_id = v_actor.household_id;
  if not found then
    raise exception 'chore_not_found';
  end if;
  if v_before.deleted_at is null then
    return;
  end if;

  update public.chores set
    deleted_at = null,
    assignee_id = case
      when not done and exists (select 1 from public.members m where m.id = assignee_id and m.left_at is not null)
        then null
      else assignee_id
    end
  where id = v_before.id returning * into v_after;

  perform private.write_activity(
    v_actor.household_id, v_actor.id, 'chore_restored',
    v_actor.display_name || ' restored ' || v_after.name,
    p_chore => v_after.id,
    p_snapshot => to_jsonb(v_after));
  perform private.after_chore_change(v_actor, v_before, v_after);
end;
$$;

-- ---------------------------------------------------------------------------
-- The first time zone is never voted on
-- ---------------------------------------------------------------------------

create or replace function public.propose_time_zone(p_actor uuid, p_time_zone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_zone text := btrim(p_time_zone);
  v_current text;
begin
  v_actor := private.act_as_real_member(p_actor);
  if v_zone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = v_zone) then
    raise exception 'invalid_time_zone';
  end if;
  select time_zone into v_current from public.households where id = v_actor.household_id;
  if v_current is null then
    -- The first choice is set_household_time_zone's.
    raise exception 'time_zone_not_set';
  end if;
  if v_current = v_zone then
    raise exception 'same_time_zone';
  end if;
  return private.open_proposal(v_actor, 'time_zone', p_time_zone => v_zone);
end;
$$;

-- ---------------------------------------------------------------------------
-- The last Member's restoration right
-- ---------------------------------------------------------------------------

-- Every archived Household the caller may restore alone, newest first.
create or replace function public.restorable_households()
returns table (id uuid, name text, archived_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select h.id, h.name, h.archived_at
  from public.households h
  join public.members m on m.id = h.restorer_id and m.household_id = h.id
  where m.account_id = (select auth.uid()) and h.archived_at is not null
    and not exists (select 1 from public.members a where a.household_id = h.id and a.left_at is null)
  order by h.archived_at desc;
$$;

-- The last Member restores the Household their departure archived and is
-- reactivated as the same Member. not_allowed for anyone else. Checked on the
-- requested Household itself, before and under its lock.
create or replace function public.restore_household(p_household uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household public.households;
  v_member public.members;
begin
  if auth.uid() is null or not exists (
    select 1 from public.households h
    join public.members m on m.id = h.restorer_id and m.household_id = h.id
    where h.id = p_household and h.archived_at is not null and m.account_id = auth.uid()
  ) then
    raise exception 'not_allowed';
  end if;
  v_household := private.lock_household(p_household);
  select * into v_member from public.members where id = v_household.restorer_id;
  if v_household.archived_at is null or v_member.account_id is distinct from auth.uid()
     or exists (select 1 from public.members where household_id = p_household and left_at is null) then
    raise exception 'not_allowed';
  end if;

  update public.members set left_at = null, left_reason = null where id = v_member.id;
  perform private.unarchive_household(p_household, v_member.id,
    v_member.display_name || ' restored ' || v_household.name);
  return p_household;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Realtime
-- ---------------------------------------------------------------------------

revoke execute on function public.record_expense(uuid, bigint, text, text, date, date, text, uuid[], text, bigint[]) from public, anon;
grant execute on function public.record_expense(uuid, bigint, text, text, date, date, text, uuid[], text, bigint[]) to authenticated;
revoke execute on function public.edit_expense(uuid, uuid, integer, bigint, text, text, date, text, uuid[], bigint[], date, text) from public, anon;
grant execute on function public.edit_expense(uuid, uuid, integer, bigint, text, text, date, text, uuid[], bigint[], date, text) to authenticated;
revoke execute on function public.respond_expense_proposal(uuid, uuid, boolean) from public, anon;
grant execute on function public.respond_expense_proposal(uuid, uuid, boolean) to authenticated;
revoke execute on function public.former_sees_expense(uuid, uuid) from public, anon;
grant execute on function public.former_sees_expense(uuid, uuid) to authenticated;
revoke execute on function public.expense_disputed(uuid) from public, anon;
grant execute on function public.expense_disputed(uuid) to authenticated;
revoke execute on function public.reduce_expense(uuid, uuid, integer, uuid[], bigint[], text) from public, anon;
grant execute on function public.reduce_expense(uuid, uuid, integer, uuid[], bigint[], text) to authenticated;
revoke execute on function public.reverse_expense(uuid, uuid, integer, text) from public, anon;
grant execute on function public.reverse_expense(uuid, uuid, integer, text) to authenticated;
revoke execute on function public.restore_chore(uuid, uuid) from public, anon;
grant execute on function public.restore_chore(uuid, uuid) to authenticated;
revoke execute on function public.propose_time_zone(uuid, text) from public, anon;
grant execute on function public.propose_time_zone(uuid, text) to authenticated;
revoke execute on function public.restorable_households() from public, anon;
grant execute on function public.restorable_households() to authenticated;
revoke execute on function public.restore_household(uuid) from public, anon;
grant execute on function public.restore_household(uuid) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

alter publication supabase_realtime drop table public.schedule_rotations;
alter publication supabase_realtime add table public.money_signals;
