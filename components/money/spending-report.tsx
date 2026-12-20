"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { useActingMember } from "@/components/household/acting-member";
import { Icon } from "@/components/ui/icons";
import { Section } from "@/components/ui/section";
import { button } from "@/components/ui/styles";
import { shortDate } from "@/lib/board/weeks";
import { householdToday } from "@/lib/household/today";
import { CATEGORIES, categoryLabel, formatMoney } from "@/lib/money";
import {
  monthLabel,
  reportError,
  reportFilters,
  memberDrill,
  pagedRuns,
  reportQuery,
  type RecordsQuery,
  type ReportFilters,
  type SpendingRecord,
} from "@/lib/money/report";
import {
  loadSpendingRecords,
  loadSpendingReport,
  type MoneyTotal,
  type RecordCursor,
  type SpendingReport,
} from "@/lib/money/report-data";
import { useLiveLoad } from "./use-live-load";

const RECORDS_PAGE = 50;

type Drill = { label: string } & RecordsQuery;

const input =
  "block min-h-12 w-full rounded-sm border border-line-strong bg-surface px-3.5 py-[11px] text-md transition-[border-color] duration-(--duration-hover)";

/**
 * Spending reports (Household Pro): monthly, category and Member totals for a
 * range of Household-local months, the expenses behind any total, and the
 * same data as CSV. Reversed expenses and repayments aren't spending;
 * disputed expenses count and are shown apart. Free Households see what the
 * report is and where to upgrade; the server refuses the data either way.
 */
export function SpendingReportScreen() {
  const { household } = useActingMember();
  const today = householdToday(household);
  const [raw, setRaw] = useState(() => {
    const defaults = reportFilters(new URLSearchParams(), today);
    return defaults.ok ? defaults.filters : { from: today.slice(0, 7), to: today.slice(0, 7), category: null, member: null };
  });
  const parsed = reportFilters(new URLSearchParams(reportQuery(raw)), today);

  return (
    <main id="main" className="mx-auto flex w-full max-w-[864px] flex-1 flex-col gap-8 px-4 pt-[18px] pb-28 md:px-8 md:pt-8 md:pb-12">
      <div className="flex flex-col gap-2">
        <Link href={`/h/${household.id}/money`} className="flex items-center gap-1 text-sm font-semibold text-primary">
          <Icon name="left" small />
          Money
        </Link>
        <h1 className="text-2xl font-bold">Spending reports</h1>
      </div>
      {!household.pro ? (
        <div className="flex flex-col gap-3 rounded-lg bg-lavender p-4">
          <p>
            Monthly and category totals, paid compared with Shares, and CSV export are part of Household Pro. Expenses,
            balances and repayments stay free.
          </p>
          <Link href={`/h/${household.id}/pro`} className={`${button.primary} self-start`}>
            Compare Free and Pro
          </Link>
        </div>
      ) : (
        <>
          <Filters filters={raw} onChange={setRaw} />
          {parsed.ok ? (
            <Report key={reportQuery(parsed.filters)} filters={parsed.filters} />
          ) : (
            <p role="status" className="text-sm text-danger">
              {reportError("invalid_report_filter")}
            </p>
          )}
        </>
      )}
    </main>
  );
}

function Filters({ filters, onChange }: { filters: ReportFilters; onChange: (f: ReportFilters) => void }) {
  const { members } = useActingMember();
  const id = useId();
  return (
    <form className="grid gap-4 md:grid-cols-4" onSubmit={(e) => e.preventDefault()} aria-label="Report filters">
      <div>
        <label htmlFor={`${id}-from`} className="mb-2 block text-sm font-semibold">
          From
        </label>
        <input
          id={`${id}-from`}
          type="month"
          className={input}
          value={filters.from}
          required
          onChange={(e) => onChange({ ...filters, from: e.target.value })}
        />
      </div>
      <div>
        <label htmlFor={`${id}-to`} className="mb-2 block text-sm font-semibold">
          To
        </label>
        <input
          id={`${id}-to`}
          type="month"
          className={input}
          value={filters.to}
          required
          onChange={(e) => onChange({ ...filters, to: e.target.value })}
        />
      </div>
      <div>
        <label htmlFor={`${id}-category`} className="mb-2 block text-sm font-semibold">
          Category
        </label>
        <select
          id={`${id}-category`}
          className={input}
          value={filters.category ?? ""}
          onChange={(e) => onChange({ ...filters, category: e.target.value || null })}
        >
          <option value="">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-member`} className="mb-2 block text-sm font-semibold">
          Member
        </label>
        <select
          id={`${id}-member`}
          className={input}
          value={filters.member ?? ""}
          onChange={(e) => onChange({ ...filters, member: e.target.value || null })}
        >
          <option value="">Everyone</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName}
              {m.former ? " (former)" : ""}
            </option>
          ))}
        </select>
      </div>
    </form>
  );
}

function Report({ filters }: { filters: ReportFilters }) {
  const { household, members, dataVersion } = useActingMember();
  const [drill, setDrill] = useState<Drill | null>(null);
  const load = useCallback(async () => {
    const result = await loadSpendingReport(createClient(), household.id, filters);
    if (!result.ok) throw new Error(result.code);
    return result.report;
  }, [household.id, filters]);
  const listen = useCallback(
    (channel: RealtimeChannel, refresh: () => void) => {
      const filter = `household_id=eq.${household.id}`;
      return channel
        .on("postgres_changes", { event: "*", schema: "public", table: "expenses", filter }, refresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "disputes", filter }, refresh);
    },
    [household.id],
  );
  const { status, value: report, refetch } = useLiveLoad(`spending:${household.id}`, load, listen, dataVersion);
  const csvHref = `/h/${household.id}/money/reports/csv?${reportQuery(filters)}`;

  if (status === "loading") {
    return (
      <p role="status" className="text-muted">
        Loading the report…
      </p>
    );
  }
  if (!report) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-muted">Couldn&apos;t load the report.</p>
        <button type="button" className={button.ghost} onClick={() => void refetch()}>
          Try again
        </button>
      </div>
    );
  }

  const range = filters.from === filters.to ? monthLabel(filters.from) : `${monthLabel(filters.from)} to ${monthLabel(filters.to)}`;
  return (
    <>
      {status === "error" && (
        <p role="status" className="text-sm text-danger">
          Couldn&apos;t refresh. What you see may be out of date.
        </p>
      )}
      <Totals report={report} range={range} csvHref={csvHref} />
      {filters.member && (
        <p className="text-sm text-muted">
          Showing whole expenses {members.find((m) => m.id === filters.member)?.displayName ?? "this Member"} paid or has a Share in, so
          totals can be more than their own Share.
        </p>
      )}
      {report.totals.length > 0 && (
        <>
          <Months
            report={report}
            onDrill={(month) => setDrill({ label: monthLabel(month), filters: { ...filters, from: month, to: month }, alsoMember: null })}
          />
          <Categories
            report={report}
            onDrill={(category) => setDrill({ label: categoryLabel(category), filters: { ...filters, category }, alsoMember: null })}
          />
          <Members report={report} onDrill={(id, name) => setDrill({ label: name, ...memberDrill(filters, id) })} />
        </>
      )}
      {drill && (
        <Records key={`${reportQuery(drill.filters)}|${drill.alsoMember ?? ""}`} drill={drill} report={report} onClose={() => setDrill(null)} />
      )}
    </>
  );
}

function disputedNote(t: { disputed: number; currency: string }) {
  return t.disputed > 0 ? `${formatMoney(t.disputed, t.currency)} of it disputed` : null;
}

function Totals({ report, range, csvHref }: { report: SpendingReport; range: string; csvHref: string }) {
  return (
    <Section
      title={range}
      aside={
        report.totals.length > 0 && (
          <a href={csvHref} download className={button.secondary}>
            Download CSV
          </a>
        )
      }
    >
      {report.totals.length === 0 ? (
        <p className="text-muted">No spending in this range. Reversed expenses and repayments never count as spending.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {report.totals.map((t) => (
            <li key={t.currency}>
              <p className="text-xl font-bold">{formatMoney(t.total, t.currency)}</p>
              <p className="text-sm text-muted">
                {t.count === 1 ? "1 expense" : `${t.count} expenses`}
                {disputedNote(t) && ` · ${disputedNote(t)}`}. Reversed expenses and repayments aren&apos;t spending.
              </p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function TotalRow({ label, total, onDrill }: { label: string; total: MoneyTotal; onDrill: () => void }) {
  const note = disputedNote(total);
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-lg bg-surface p-4 inset-shadow-ring">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{label}</p>
        <p className="text-sm text-muted">
          {total.count === 1 ? "1 expense" : `${total.count} expenses`}
          {note && ` · ${note}`}
        </p>
      </div>
      <p className="font-bold">{formatMoney(total.total, total.currency)}</p>
      <button type="button" className={button.ghost} onClick={onDrill} aria-label={`Expenses behind ${label}`}>
        Expenses
      </button>
    </li>
  );
}

function Months({ report, onDrill }: { report: SpendingReport; onDrill: (month: string) => void }) {
  return (
    <Section title="By month">
      <ul className="flex flex-col gap-2">
        {report.months.map((m) => (
          <TotalRow key={`${m.month}|${m.currency}`} label={monthLabel(m.month)} total={m} onDrill={() => onDrill(m.month)} />
        ))}
      </ul>
    </Section>
  );
}

function Categories({ report, onDrill }: { report: SpendingReport; onDrill: (category: string) => void }) {
  return (
    <Section title="By category">
      <ul className="flex flex-col gap-2">
        {report.categories.map((c) => (
          <TotalRow
            key={`${c.category}|${c.currency}`}
            label={categoryLabel(c.category)}
            total={c}
            onDrill={() => onDrill(c.category)}
          />
        ))}
      </ul>
    </Section>
  );
}

function Members({ report, onDrill }: { report: SpendingReport; onDrill: (id: string, name: string) => void }) {
  return (
    <Section title="Paid and Shares">
      <p className="text-sm text-muted">
        Paid is what each person paid for. Share is their part of the cost. The gap is what repayments settle.
      </p>
      <ul className="flex flex-col gap-2">
        {report.members.map((m) => {
          const money = (n: number) => formatMoney(n, m.currency);
          const disputed = m.disputedPaid > 0 || m.disputedAllocated > 0;
          return (
            <li key={`${m.memberId}|${m.currency}`} className="flex flex-wrap items-center gap-3 rounded-lg bg-surface p-4 inset-shadow-ring">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {m.name}
                  {m.former && <span className="font-normal text-muted"> (former Member)</span>}
                </p>
                <p className="text-sm">
                  Paid {money(m.paid)} · Share {money(m.allocated)}
                </p>
                {disputed && (
                  <p className="text-sm text-muted">
                    Disputed: paid {money(m.disputedPaid)}, Share {money(m.disputedAllocated)}
                  </p>
                )}
              </div>
              <button type="button" className={button.ghost} onClick={() => onDrill(m.memberId, m.name)} aria-label={`Expenses of ${m.name}`}>
                Expenses
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/**
 * The expenses behind a total, page by page. `report` is the summary they sit
 * under: each time it refreshes (another Member's change), the records load
 * again from the first page, so they never disagree with the totals.
 */
function Records({ drill, report, onClose }: { drill: Drill; report: SpendingReport; onClose: () => void }) {
  const { household } = useActingMember();
  const [records, setRecords] = useState<SpendingRecord[]>([]);
  const [next, setNext] = useState<RecordCursor | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  // Only the latest run's answers count: a slow Show more can't append to a refreshed list.
  const [runs] = useState(pagedRuns);

  const fetchPage = useCallback(
    async (after: RecordCursor | null) => {
      const current = runs.start(after === null);
      const page = await loadSpendingRecords(createClient(), household.id, drill.filters, {
        after,
        limit: RECORDS_PAGE,
        alsoMember: drill.alsoMember,
      });
      if (!current()) return;
      if (!page.ok) {
        // A failed refresh leaves nothing stale to continue from.
        if (!after) {
          setRecords([]);
          setNext(null);
        }
        setState("error");
        return;
      }
      setRecords((rs) => (after ? [...rs, ...page.records] : page.records));
      setNext(page.next);
      setState("ready");
    },
    [runs, household.id, drill.filters, drill.alsoMember],
  );

  useEffect(() => {
    // The records live in the browser's Supabase session: loading from an effect is the point
    // (state is only set once the response arrives).
    // `report` changes whenever the summary refreshes: start again from the first page.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchPage(null);
  }, [fetchPage, report]);

  function more(after: RecordCursor | null) {
    setState("loading");
    void fetchPage(after);
  }

  const heading = useMemo(() => `Expenses behind ${drill.label}`, [drill.label]);
  return (
    <Section
      title={heading}
      aside={
        <button type="button" className={button.ghost} onClick={onClose}>
          Close
        </button>
      }
    >
      {records.length === 0 && state === "ready" && <p className="text-muted">No expenses.</p>}
      <ul className="flex flex-col gap-2">
        {records.map((r) => (
          <li key={r.id} className="flex flex-col gap-1 rounded-lg bg-surface p-4 inset-shadow-ring">
            <div className="flex flex-wrap items-baseline gap-3">
              <p className="min-w-0 flex-1 font-semibold break-words">{r.description}</p>
              <p className="font-bold">{formatMoney(r.total, r.currency)}</p>
            </div>
            <p className="text-sm text-muted">
              {shortDate(r.spentOn)} · {categoryLabel(r.category)} · paid by {r.payerName}
              {r.corrected && " · corrected"}
              {r.disputed && " · disputed"}
            </p>
            <p className="text-sm">
              Shares: {r.shares.map((s) => `${s.name} ${formatMoney(s.amount, r.currency)}`).join(", ")}
            </p>
          </li>
        ))}
      </ul>
      {state === "loading" && (
        <p role="status" className="text-muted">
          Loading expenses…
        </p>
      )}
      {state === "error" && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-danger">Couldn&apos;t load these expenses.</p>
          <button type="button" className={button.ghost} onClick={() => more(records.length ? next : null)}>
            Try again
          </button>
        </div>
      )}
      {next && state === "ready" && (
        <button type="button" className={`${button.secondary} self-start`} onClick={() => more(next)}>
          Show more
        </button>
      )}
    </Section>
  );
}
