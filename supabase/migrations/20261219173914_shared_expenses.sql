-- Spec 4, S4-T8: Shared expenses and balances (stories 22–26).
-- * One currency per Household (households.currency, default INR), locked by
--   its first Shared expense (or first pending proposal). Amounts are integer
--   minor units (paise, cents).
-- * Only the Payer records, edits or reverses their own expense. Every edit
--   and reversal needs a reason and the version the Payer saw (optimistic
--   concurrency: stale_expense instead of a silent overwrite). Every version
--   is kept in expense_revisions; the Activity log shows edits and reasons.
-- * Equal split: deterministic, in joining order, remainder one minor unit at
--   a time to the first participants (₹100 / 3 → 33.34, 33.33, 33.33). Exact
--   split: nonnegative Shares summing to the total.
-- * Current Members read every expense, past ones included; joining creates
--   no liability. Adding a later joiner to an older expense (or recording a
--   backdated one that includes them, or raising their Share) is held as an
--   expense_proposal until each later joiner consents. A changed proposal
--   supersedes the old one, so it needs fresh consent.
-- * public.ledger_entries: who owes whom for which source item. Balances are
--   netted pair by pair from it (lib/rules/money.ts#pairBalances).
-- Design: docs/specs/01-database-design.md ("Spec 4 decisions: shared expenses").

-- ---------------------------------------------------------------------------
-- Currencies
-- ---------------------------------------------------------------------------

create table public.currencies (
  code text primary key check (code ~ '^[A-Z]{3}$'),
  symbol text not null,
  -- Digits after the decimal point: 2 for INR (paise), 0 for JPY.
  minor_digits smallint not null check (minor_digits between 0 and 3)
);
insert into public.currencies (code, symbol, minor_digits) values
  ('INR', '₹', 2), ('USD', '$', 2), ('EUR', '€', 2), ('GBP', '£', 2), ('AUD', 'A$', 2),
  ('CAD', 'C$', 2), ('SGD', 'S$', 2), ('AED', 'AED ', 2), ('JPY', '¥', 0)
on conflict do nothing;

alter table public.currencies enable row level security;
create policy currencies_select on public.currencies for select to authenticated using (true);
revoke all on public.currencies from anon, authenticated;
grant select on public.currencies to authenticated;

alter table public.households
  add column currency text not null default 'INR' references public.currencies (code);

-- "₹1,234.50": an amount in minor units, for Activity log summaries.
create function private.money_label(p_currency text, p_minor bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select c.symbol || to_char(
    p_minor::numeric / power(10, c.minor_digits),
    case c.minor_digits when 0 then 'FM999,999,999,999,990' else 'FM999,999,999,990.' || repeat('0', c.minor_digits) end)
  from public.currencies c where c.code = p_currency;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  payer_id uuid not null,
  currency text not null references public.currencies (code),
  total_minor bigint not null check (total_minor > 0),
  category text not null
    check (category in ('groceries', 'rent', 'utilities', 'household', 'food', 'transport', 'other')),
  description text not null check (char_length(description) between 1 and 80 and description = btrim(description)),
  spent_on date not null,
  split text not null check (split in ('equal', 'exact')),
  -- Bumped by every edit and the reversal; edits must name the version they saw.
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A reversed expense stays on record but counts for nothing.
  reversed_at timestamptz,
  reversal_reason text,
  constraint expenses_household_id_id unique (household_id, id),
  constraint expenses_payer_fk foreign key (household_id, payer_id) references public.members (household_id, id),
  constraint expenses_reversal_has_reason check ((reversed_at is null) = (reversal_reason is null))
);
create index expenses_household_idx on public.expenses (household_id, spent_on desc, created_at desc);
-- Open obligations: the ledger reads only expenses that aren't reversed.
create index expenses_open_idx on public.expenses (household_id) where reversed_at is null;

create table public.expense_shares (
  household_id uuid not null,
  expense_id uuid not null,
  member_id uuid not null,
  amount_minor bigint not null check (amount_minor >= 0),
  -- Joining order of the participants: the equal split's remainder goes to the first.
  position smallint not null,
  primary key (expense_id, member_id),
  constraint expense_shares_expense_fk foreign key (household_id, expense_id)
    references public.expenses (household_id, id) on delete cascade,
  constraint expense_shares_member_fk foreign key (household_id, member_id)
    references public.members (household_id, id)
);
create index expense_shares_member_idx on public.expense_shares (member_id);

-- Every version of an expense: 1 is as recorded, then each edit and the reversal.
create table public.expense_revisions (
  id bigint generated always as identity primary key,
  household_id uuid not null,
  expense_id uuid not null,
  version integer not null,
  kind text not null check (kind in ('recorded', 'edited', 'reversed')),
  reason text,
  -- {total, currency, category, description, spent_on, split, shares: [{member_id, amount}]}
  snapshot jsonb not null,
  actor_member_id uuid not null,
  created_at timestamptz not null default now(),
  constraint expense_revisions_version unique (expense_id, version),
  constraint expense_revisions_expense_fk foreign key (household_id, expense_id)
    references public.expenses (household_id, id) on delete cascade,
  constraint expense_revisions_actor_fk foreign key (household_id, actor_member_id)
    references public.members (household_id, id)
);

-- A change held until every later joiner in it consents: a new backdated
-- expense (expense_id empty) or an edit of an existing one (base_version).
create table public.expense_proposals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  expense_id uuid,
  base_version integer,
  payer_id uuid not null,
  currency text not null references public.currencies (code),
  -- Same shape as an expense_revisions snapshot.
  proposal jsonb not null,
  reason text,
  status text not null default 'pending'
    check (status in ('pending', 'applied', 'declined', 'superseded', 'withdrawn', 'stale')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint expense_proposals_household_id_id unique (household_id, id),
  constraint expense_proposals_expense_fk foreign key (household_id, expense_id)
    references public.expenses (household_id, id) on delete cascade,
  constraint expense_proposals_payer_fk foreign key (household_id, payer_id)
    references public.members (household_id, id),
  constraint expense_proposals_edit_has_base check ((expense_id is null) = (base_version is null))
);
create index expense_proposals_pending_idx on public.expense_proposals (household_id) where status = 'pending';

-- One row per later joiner whose consent a proposal needs.
create table public.expense_consents (
  household_id uuid not null,
  proposal_id uuid not null,
  member_id uuid not null,
  -- The Share they are asked to take on.
  amount_minor bigint not null,
  decision text check (decision in ('accepted', 'declined')),
  decided_at timestamptz,
  primary key (proposal_id, member_id),
  constraint expense_consents_proposal_fk foreign key (household_id, proposal_id)
    references public.expense_proposals (household_id, id) on delete cascade,
  constraint expense_consents_member_fk foreign key (household_id, member_id)
    references public.members (household_id, id)
);
create index expense_consents_member_idx on public.expense_consents (member_id) where decision is null;

-- Current Members read everything, past expenses included (no liability comes
-- with reading). Former Members read nothing here; their limited settlement
-- view (S4-T10, ADR 0002) adds its own narrow policies.
alter table public.expenses enable row level security;
alter table public.expense_shares enable row level security;
alter table public.expense_revisions enable row level security;
alter table public.expense_proposals enable row level security;
alter table public.expense_consents enable row level security;
create policy expenses_select on public.expenses
  for select to authenticated using (public.can_see_household(household_id));
create policy expense_shares_select on public.expense_shares
  for select to authenticated using (public.can_see_household(household_id));
create policy expense_revisions_select on public.expense_revisions
  for select to authenticated using (public.can_see_household(household_id));
create policy expense_proposals_select on public.expense_proposals
  for select to authenticated using (public.can_see_household(household_id));
create policy expense_consents_select on public.expense_consents
  for select to authenticated using (public.can_see_household(household_id));
revoke all on public.expenses, public.expense_shares, public.expense_revisions,
  public.expense_proposals, public.expense_consents from anon, authenticated;
grant select on public.expenses, public.expense_shares, public.expense_revisions,
  public.expense_proposals, public.expense_consents to authenticated;

-- Who owes whom, one row per source item. Today: each Share of a live expense
-- that isn't the Payer's own. S4-T9 adds confirmed Settlements (flowing the
-- other way) and marks disputed items; S4-T10 reads it for Former Members.
-- security_invoker: the reader's row-level security applies.
create view public.ledger_entries with (security_invoker = true) as
select
  e.household_id,
  'expense'::text as source,
  e.id as source_id,
  s.member_id as debtor_id,
  e.payer_id as creditor_id,
  s.amount_minor,
  e.spent_on as occurred_on,
  e.currency,
  false as disputed
from public.expenses e
join public.expense_shares s on s.expense_id = e.id
where e.reversed_at is null and s.member_id <> e.payer_id and s.amount_minor > 0;
revoke all on public.ledger_entries from anon, authenticated;
grant select on public.ledger_entries to authenticated;

insert into public.activity_kinds (kind) values
  ('currency_set'), ('expense_added'), ('expense_edited'), ('expense_reversed'),
  ('expense_proposed'), ('expense_consent_given'), ('expense_consent_declined'), ('expense_proposal_withdrawn')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- When the Member's current membership began: joining, or their latest rejoin.
create function private.member_since(p_member uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(m.created_at, (
    select max(a.created_at) from public.activity a
    where a.household_id = m.household_id and a.actor_member_id = m.id and a.kind = 'member_rejoined'
  ))
  from public.members m where m.id = p_member;
$$;

-- Checks an expense's own fields. Returns the trimmed description.
create function private.check_expense_fields(
  p_total bigint, p_category text, p_description text, p_spent_on date, p_today date
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_description text := btrim(p_description);
begin
  perform private.check_today(p_today);
  if p_total is null or p_total <= 0 or p_total > 100000000000 then
    raise exception 'invalid_amount';
  end if;
  if p_category is null
     or p_category not in ('groceries', 'rent', 'utilities', 'household', 'food', 'transport', 'other') then
    raise exception 'invalid_category';
  end if;
  if v_description is null or char_length(v_description) not between 1 and 80 then
    raise exception 'invalid_description';
  end if;
  if p_spent_on is null or p_spent_on > p_today or p_spent_on < p_today - 3650 then
    raise exception 'invalid_date';
  end if;
  return v_description;
end;
$$;

-- The Shares, in joining order: [{member_id, amount}]. Participants must be
-- distinct current Members. Equal: the total divided with the remainder one
-- minor unit at a time to the first (lib/rules/money.ts#equalSplit). Exact:
-- p_amounts, matching p_participants, nonnegative and summing to the total.
create function private.build_shares(
  p_household uuid, p_total bigint, p_split text, p_participants uuid[], p_amounts bigint[]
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
       where m.household_id = p_household and m.left_at is null and m.id = any (p_participants)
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
  return v_shares;
end;
$$;

-- The later joiners whose consent the Shares need: a Member whose current
-- membership began after the expense's date, or after it was recorded (for an
-- existing expense), and who is being added or whose Share goes up.
create function private.consent_needed(p_expense public.expenses, p_shares jsonb, p_spent_on date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(s order by ord), '[]'::jsonb)
  from jsonb_array_elements(p_shares) with ordinality as t(s, ord)
  where (
      private.member_since((s->>'member_id')::uuid)::date > p_spent_on
      or (p_expense.id is not null and private.member_since((s->>'member_id')::uuid) > p_expense.created_at)
    )
    and (
      p_expense.id is null
      or (s->>'amount')::bigint > coalesce((
        select es.amount_minor from public.expense_shares es
        where es.expense_id = p_expense.id and es.member_id = (s->>'member_id')::uuid
      ), -1)
    );
$$;

-- An expense's current state, as stored in revisions and proposals.
create function private.expense_snapshot(p_expense uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'total', e.total_minor, 'currency', e.currency, 'category', e.category,
    'description', e.description, 'spent_on', e.spent_on, 'split', e.split,
    'shares', coalesce((
      select jsonb_agg(jsonb_build_object('member_id', s.member_id, 'amount', s.amount_minor) order by s.position)
      from public.expense_shares s where s.expense_id = e.id
    ), '[]'::jsonb))
  from public.expenses e where e.id = p_expense;
$$;

-- "Rahul, Maya and Sam"
create function private.member_names(p_shares jsonb)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select string_agg(m.display_name, ', ' order by t.ord)
  from jsonb_array_elements(p_shares) with ordinality as t(s, ord)
  join public.members m on m.id = (t.s->>'member_id')::uuid;
$$;

-- Records (p_expense null) or updates an expense to p_state, replaces its
-- Shares, keeps the revision and writes the Activity log entry as the Payer.
-- Returns the expense id. Callers have checked everything under the lock.
create function private.apply_expense(
  p_household uuid,
  p_expense uuid,
  p_payer public.members,
  p_currency text,
  p_state jsonb,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := p_expense;
  v_before jsonb;
  v_version integer;
  v_changes jsonb := '{}'::jsonb;
  v_field text;
  v_summary text;
  v_label text := private.money_label(p_currency, (p_state->>'total')::bigint);
begin
  if v_id is null then
    insert into public.expenses (household_id, payer_id, currency, total_minor, category, description, spent_on, split)
    values (p_household, p_payer.id, p_currency, (p_state->>'total')::bigint, p_state->>'category',
            p_state->>'description', (p_state->>'spent_on')::date, p_state->>'split')
    returning id, version into v_id, v_version;
  else
    v_before := private.expense_snapshot(v_id);
    update public.expenses set
      total_minor = (p_state->>'total')::bigint, category = p_state->>'category',
      description = p_state->>'description', spent_on = (p_state->>'spent_on')::date,
      split = p_state->>'split', version = version + 1, updated_at = now()
    where id = v_id
    returning version into v_version;
    delete from public.expense_shares where expense_id = v_id;
  end if;

  insert into public.expense_shares (household_id, expense_id, member_id, amount_minor, position)
  select p_household, v_id, (t.s->>'member_id')::uuid, (t.s->>'amount')::bigint, t.ord
  from jsonb_array_elements(p_state->'shares') with ordinality as t(s, ord);

  insert into public.expense_revisions (household_id, expense_id, version, kind, reason, snapshot, actor_member_id)
  values (p_household, v_id, v_version, case when v_before is null then 'recorded' else 'edited' end,
          p_reason, private.expense_snapshot(v_id), p_payer.id);

  if v_before is null then
    v_summary := p_payer.display_name || ' added ' || (p_state->>'description') || ': ' || v_label
      || case p_state->>'split' when 'equal' then ', split equally between ' else ', split between ' end
      || private.member_names(p_state->'shares');
    perform private.write_activity(p_household, p_payer.id, 'expense_added', v_summary,
      p_snapshot => jsonb_build_object('expense_id', v_id) || private.expense_snapshot(v_id),
      p_actor_account => p_payer.account_id);
  else
    foreach v_field in array array['total', 'category', 'description', 'spent_on', 'split', 'shares'] loop
      if v_before->v_field is distinct from p_state->v_field then
        v_changes := v_changes || jsonb_build_object(v_field, jsonb_build_object('old', v_before->v_field, 'new', p_state->v_field));
      end if;
    end loop;
    v_summary := p_payer.display_name || ' edited ' || (p_state->>'description') || ': ' || v_label
      || case when v_before->'total' is distinct from p_state->'total'
           then ' (was ' || private.money_label(p_currency, (v_before->>'total')::bigint) || ')' else '' end
      || '. Reason: ' || p_reason;
    perform private.write_activity(p_household, p_payer.id, 'expense_edited', v_summary,
      p_changes => v_changes,
      p_snapshot => jsonb_build_object('expense_id', v_id) || private.expense_snapshot(v_id),
      p_actor_account => p_payer.account_id);
  end if;
  return v_id;
end;
$$;

-- Closes the expense's pending proposals (a newer change replaces them).
create function private.supersede_expense_proposals(p_expense uuid, p_status text default 'superseded')
returns void
language sql
security definer
set search_path = ''
as $$
  update public.expense_proposals set status = p_status, resolved_at = now()
  where expense_id = p_expense and status = 'pending';
$$;

-- Holds a change until every later joiner in p_needed consents. Returns the
-- proposal id. Notifies each of them.
create function private.open_expense_proposal(
  p_payer public.members,
  p_expense uuid,
  p_base_version integer,
  p_currency text,
  p_state jsonb,
  p_reason text,
  p_needed jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_need record;
  v_summary text;
  v_activity bigint;
begin
  insert into public.expense_proposals (household_id, expense_id, base_version, payer_id, currency, proposal, reason)
  values (p_payer.household_id, p_expense, p_base_version, p_payer.id, p_currency, p_state, p_reason)
  returning id into v_id;

  for v_need in
    select m.id, m.display_name, m.account_id, (t.s->>'amount')::bigint as amount
    from jsonb_array_elements(p_needed) with ordinality as t(s, ord)
    join public.members m on m.id = (t.s->>'member_id')::uuid
    order by t.ord
  loop
    insert into public.expense_consents (household_id, proposal_id, member_id, amount_minor)
    values (p_payer.household_id, v_id, v_need.id, v_need.amount);
    v_summary := p_payer.display_name || ' asked ' || v_need.display_name || ' to share '
      || (p_state->>'description') || ': ' || private.money_label(p_currency, v_need.amount)
      || ' of ' || private.money_label(p_currency, (p_state->>'total')::bigint);
    v_activity := private.write_activity(p_payer.household_id, p_payer.id, 'expense_proposed', v_summary,
      p_snapshot => jsonb_build_object('proposal_id', v_id, 'expense_id', p_expense));
    if v_need.account_id is not null then
      perform private.notify(p_payer.household_id, v_need.account_id, 'expense_proposed', v_summary, v_activity,
        jsonb_build_object('proposal_id', v_id));
    end if;
  end loop;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Database actions
-- ---------------------------------------------------------------------------

-- Any current Member sets the currency, until the first expense locks it.
create function public.set_household_currency(p_actor uuid, p_currency text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_household public.households;
begin
  v_actor := private.act_as(p_actor);
  if not exists (select 1 from public.currencies where code = p_currency) then
    raise exception 'invalid_currency';
  end if;
  select * into v_household from public.households where id = v_actor.household_id;
  if v_household.currency = p_currency then
    return;
  end if;
  if exists (select 1 from public.expenses where household_id = v_household.id)
     or exists (select 1 from public.expense_proposals where household_id = v_household.id and status = 'pending') then
    raise exception 'currency_locked';
  end if;
  update public.households set currency = p_currency where id = v_household.id;
  perform private.write_activity(v_household.id, v_actor.id, 'currency_set',
    v_actor.display_name || ' set the Household currency to ' || p_currency);
end;
$$;

-- The acting Member records an expense they paid. Returns
-- {status: 'recorded', expense_id} or, when a later joiner is included in a
-- backdated expense, {status: 'awaiting_consent', proposal_id}.
create function public.record_expense(
  p_actor uuid,
  p_total bigint,
  p_category text,
  p_description text,
  p_spent_on date,
  p_today date,
  p_split text,
  p_participants uuid[],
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
  v_state := jsonb_build_object(
    'total', p_total, 'category', p_category,
    'description', private.check_expense_fields(p_total, p_category, p_description, p_spent_on, p_today),
    'spent_on', p_spent_on, 'split', p_split,
    'shares', private.build_shares(v_actor.household_id, p_total, p_split, p_participants, p_amounts));
  select currency into v_currency from public.households where id = v_actor.household_id;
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

-- The Payer, and only the Payer, the expense as it is now (p_version).
create function private.payers_expense(p_actor public.members, p_expense uuid, p_version integer)
returns public.expenses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expense public.expenses;
begin
  select * into v_expense from public.expenses where id = p_expense and household_id = p_actor.household_id;
  if not found then
    raise exception 'expense_not_found';
  end if;
  if v_expense.payer_id <> p_actor.id then
    raise exception 'not_payer';
  end if;
  if v_expense.reversed_at is not null then
    raise exception 'expense_reversed';
  end if;
  if p_version is distinct from v_expense.version then
    raise exception 'stale_expense';
  end if;
  return v_expense;
end;
$$;

-- The Payer corrects their expense. Needs the version they saw and a reason.
-- Returns {status: 'edited', version}, {status: 'unchanged'} or, when it adds
-- a later joiner or raises their Share, {status: 'awaiting_consent', proposal_id}.
-- Any pending proposal for the expense is superseded.
create function public.edit_expense(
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
    'shares', private.build_shares(v_actor.household_id, p_total, p_split, p_participants, p_amounts));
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

-- The Payer reverses their expense: it stays on record and counts for nothing.
create function public.reverse_expense(p_actor uuid, p_expense uuid, p_version integer, p_reason text)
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
  v_actor := private.act_as(p_actor);
  v_expense := private.payers_expense(v_actor, p_expense, p_version);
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

-- A later joiner answers a proposal that asks them to share an expense.
-- Returns {status}: 'waiting' (others still to answer), 'applied', 'declined',
-- or, for a proposal that is no longer pending, its final status ('superseded',
-- 'withdrawn', 'stale', …). Applying rechecks everything: if the expense has
-- changed or a participant has left, the proposal is 'stale' and nothing moves.
create function public.respond_expense_proposal(p_actor uuid, p_proposal uuid, p_accept boolean)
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

-- The Payer withdraws a pending proposal. Doing it again does nothing.
create function public.withdraw_expense_proposal(p_actor uuid, p_proposal uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.members;
  v_proposal public.expense_proposals;
begin
  v_actor := private.act_as(p_actor);
  select * into v_proposal from public.expense_proposals
  where id = p_proposal and household_id = v_actor.household_id and payer_id = v_actor.id;
  if not found then
    raise exception 'proposal_not_found';
  end if;
  if v_proposal.status <> 'pending' then
    return;
  end if;
  update public.expense_proposals set status = 'withdrawn', resolved_at = now() where id = p_proposal;
  perform private.write_activity(v_actor.household_id, v_actor.id, 'expense_proposal_withdrawn',
    v_actor.display_name || ' withdrew the request to share ' || (v_proposal.proposal->>'description'),
    p_snapshot => jsonb_build_object('proposal_id', p_proposal, 'expense_id', v_proposal.expense_id));
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and Realtime
-- ---------------------------------------------------------------------------

revoke execute on function public.set_household_currency(uuid, text) from public, anon;
grant execute on function public.set_household_currency(uuid, text) to authenticated;
revoke execute on function public.record_expense(uuid, bigint, text, text, date, date, text, uuid[], bigint[]) from public, anon;
grant execute on function public.record_expense(uuid, bigint, text, text, date, date, text, uuid[], bigint[]) to authenticated;
revoke execute on function public.edit_expense(uuid, uuid, integer, bigint, text, text, date, text, uuid[], bigint[], date, text) from public, anon;
grant execute on function public.edit_expense(uuid, uuid, integer, bigint, text, text, date, text, uuid[], bigint[], date, text) to authenticated;
revoke execute on function public.reverse_expense(uuid, uuid, integer, text) from public, anon;
grant execute on function public.reverse_expense(uuid, uuid, integer, text) to authenticated;
revoke execute on function public.respond_expense_proposal(uuid, uuid, boolean) from public, anon;
grant execute on function public.respond_expense_proposal(uuid, uuid, boolean) to authenticated;
revoke execute on function public.withdraw_expense_proposal(uuid, uuid) from public, anon;
grant execute on function public.withdraw_expense_proposal(uuid, uuid) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

-- The money screen has its own channel on these (it doesn't refresh the board).
alter publication supabase_realtime add table public.expenses, public.expense_proposals, public.expense_consents;
