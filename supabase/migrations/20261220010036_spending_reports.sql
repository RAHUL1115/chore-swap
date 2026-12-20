-- Spec 5 (#29), S5-T7: spending reports and CSV (stories 16–18). Household Pro.
-- Design: docs/specs/01-database-design.md ("Spec 5 decisions: spending reports").
--
-- - Spending is every Shared expense that isn't reversed, as last corrected
--   (amount, category, Shares and date all as they stand now), dated by its
--   Household-local expense date (expenses.spent_on). Reversed expenses and
--   repayments (settlements) are never spending. The Pro upgrade's expense is
--   an ordinary Shared expense, so it counts once like any other.
-- - Disputed expenses (an open Dispute) still count, and every total also
--   carries the disputed part separately.
-- - Member summary: paid = totals of the expenses they paid; allocated = their
--   Shares. Former Members still appear (their history stays).
-- - Filters: a month range of at most 24 months (first days of months), an
--   optional category, and an optional Member (expenses they paid or have a
--   Share in). Grouped by currency too, in case a Household ever holds two.
-- - spending_records: the expenses behind a total, in a stable order
--   (spent_on, created_at, id) with keyset pagination of at most 500 a page.
--   The CSV export reads it page by page.
-- - Both are paid reads: private.require_pro_reader (current Member of a Pro
--   Household; archived Households can still read). Nothing here exposes
--   another Household, payment payloads or credentials.

-- The keyset order: an index matching (household, spent_on, created_at, id).
create index if not exists expenses_report_idx
  on public.expenses (household_id, spent_on, created_at, id) where reversed_at is null;

-- Checks a report's filters, raising invalid_report_filter; returns the end of the range (exclusive).
create function private.report_range_end(
  p_household uuid, p_from date, p_to date, p_category text, p_member uuid
)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_from is null or p_to is null
    or p_from <> date_trunc('month', p_from)::date or p_to <> date_trunc('month', p_to)::date
    or p_to < p_from or p_to >= (p_from + interval '24 months')::date then
    raise exception 'invalid_report_filter';
  end if;
  if p_category is not null
    and p_category not in ('groceries', 'rent', 'utilities', 'household', 'food', 'transport', 'other') then
    raise exception 'invalid_report_filter';
  end if;
  if p_member is not null
    and not exists (select 1 from public.members m where m.id = p_member and m.household_id = p_household) then
    raise exception 'invalid_report_filter';
  end if;
  return (p_to + interval '1 month')::date;
end;
$$;

-- The expenses a report covers: not reversed, in range, matching the filters.
create function private.report_expenses(
  p_household uuid, p_from date, p_end date, p_category text, p_member uuid
)
returns setof public.expenses
language sql
stable
security definer
set search_path = ''
as $$
  select e.*
  from public.expenses e
  where e.household_id = p_household
    and e.reversed_at is null
    and e.spent_on >= p_from and e.spent_on < p_end
    and (p_category is null or e.category = p_category)
    and (p_member is null or e.payer_id = p_member
      or exists (select 1 from public.expense_shares s where s.expense_id = e.id and s.member_id = p_member));
$$;

-- Monthly, category and Member summaries plus overall totals. Amounts in minor units.
create function public.spending_report(
  p_household uuid,
  p_from date,
  p_to date,
  p_category text default null,
  p_member uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_end date;
  v_result jsonb;
begin
  perform private.require_pro_reader(p_household);
  v_end := private.report_range_end(p_household, p_from, p_to, p_category, p_member);

  with spent as (
    select e.id, e.payer_id, e.currency, e.total_minor, e.category,
      to_char(e.spent_on, 'YYYY-MM') as month,
      private.expense_disputed(e.id) as disputed
    from private.report_expenses(p_household, p_from, v_end, p_category, p_member) e
  ),
  shares as (
    select s.member_id, sp.currency, s.amount_minor, sp.disputed
    from spent sp
    join public.expense_shares s on s.expense_id = sp.id
  ),
  member_rows as (
    select member_id, currency, sum(paid) as paid, sum(allocated) as allocated,
      sum(disputed_paid) as disputed_paid, sum(disputed_allocated) as disputed_allocated
    from (
      select payer_id as member_id, currency, total_minor as paid, 0::bigint as allocated,
        case when disputed then total_minor else 0 end as disputed_paid, 0::bigint as disputed_allocated
      from spent
      union all
      select member_id, currency, 0, amount_minor, 0, case when disputed then amount_minor else 0 end
      from shares
    ) x
    group by member_id, currency
  )
  select jsonb_build_object(
    'months', coalesce((
      select jsonb_agg(jsonb_build_object(
          'month', month, 'currency', currency, 'total', total, 'disputed', disputed, 'count', n)
        order by month, currency)
      from (
        select month, currency, sum(total_minor) as total,
          sum(case when disputed then total_minor else 0 end) as disputed, count(*) as n
        from spent group by month, currency
      ) m), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object(
          'category', category, 'currency', currency, 'total', total, 'disputed', disputed, 'count', n)
        order by currency, total desc, category)
      from (
        select category, currency, sum(total_minor) as total,
          sum(case when disputed then total_minor else 0 end) as disputed, count(*) as n
        from spent group by category, currency
      ) c), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
          'member_id', r.member_id, 'name', m.display_name, 'former', m.left_at is not null,
          'currency', r.currency, 'paid', r.paid, 'allocated', r.allocated,
          'disputed_paid', r.disputed_paid, 'disputed_allocated', r.disputed_allocated)
        order by r.currency, m.created_at, m.id)
      from member_rows r
      join public.members m on m.id = r.member_id), '[]'::jsonb),
    'totals', coalesce((
      select jsonb_agg(jsonb_build_object(
          'currency', currency, 'total', total, 'disputed', disputed, 'count', n)
        order by currency)
      from (
        select currency, sum(total_minor) as total,
          sum(case when disputed then total_minor else 0 end) as disputed, count(*) as n
        from spent group by currency
      ) t), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

revoke execute on function public.spending_report(uuid, date, date, text, uuid) from public, anon;
grant execute on function public.spending_report(uuid, date, date, text, uuid) to authenticated;

-- The expenses behind a report, one page at a time, oldest first:
-- (spent_on, created_at, id). Pass the last row's three values as p_after_*
-- for the next page; `next` is null on the last page.
create function public.spending_records(
  p_household uuid,
  p_from date,
  p_to date,
  p_category text default null,
  p_member uuid default null,
  p_after_spent_on date default null,
  p_after_created_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_end date;
  v_rows jsonb;
  v_count integer;
  v_last jsonb;
begin
  perform private.require_pro_reader(p_household);
  v_end := private.report_range_end(p_household, p_from, p_to, p_category, p_member);
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'invalid_report_filter';
  end if;
  if (p_after_spent_on is null) <> (p_after_created_at is null) or (p_after_spent_on is null) <> (p_after_id is null) then
    raise exception 'invalid_report_filter';
  end if;

  with page as (
    select e.*
    from private.report_expenses(p_household, p_from, v_end, p_category, p_member) e
    where p_after_spent_on is null
      or (e.spent_on, e.created_at, e.id) > (p_after_spent_on, p_after_created_at, p_after_id)
    order by e.spent_on, e.created_at, e.id
    limit p_limit + 1
  ),
  numbered as (
    select p.*, row_number() over (order by p.spent_on, p.created_at, p.id) as n from page p
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id,
        'spent_on', e.spent_on,
        'created_at', e.created_at,
        'category', e.category,
        'description', e.description,
        'payer_id', e.payer_id,
        'payer_name', payer.display_name,
        'total', e.total_minor,
        'currency', e.currency,
        'disputed', private.expense_disputed(e.id),
        'corrected', e.version > 1,
        'shares', coalesce((
          select jsonb_agg(jsonb_build_object('member_id', s.member_id, 'name', m.display_name, 'amount', s.amount_minor)
            order by s.position, s.member_id)
          from public.expense_shares s
          join public.members m on m.id = s.member_id
          where s.expense_id = e.id), '[]'::jsonb))
      order by e.spent_on, e.created_at, e.id) filter (where e.n <= p_limit), '[]'::jsonb),
    count(*)
  into v_rows, v_count
  from numbered e
  join public.members payer on payer.id = e.payer_id;

  if v_count > p_limit then
    v_last := v_rows -> (p_limit - 1);
    return jsonb_build_object('rows', v_rows, 'next', jsonb_build_object(
      'spent_on', v_last -> 'spent_on', 'created_at', v_last -> 'created_at', 'id', v_last -> 'id'));
  end if;
  return jsonb_build_object('rows', v_rows, 'next', null);
end;
$$;

revoke execute on function public.spending_records(uuid, date, date, text, uuid, date, timestamptz, uuid, integer) from public, anon;
grant execute on function public.spending_records(uuid, date, date, text, uuid, date, timestamptz, uuid, integer) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
