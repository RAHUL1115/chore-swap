import { NOT_ALLOWED, PRO_REQUIRED } from "@/lib/errors/codes";
import { amountInput, CATEGORIES, categoryLabel } from "@/lib/money";

/**
 * Spending reports and their CSV (Household Pro, spec 5 stories 16–18).
 * Spending is every Shared expense that isn't reversed, as last corrected,
 * dated by its Household-local expense date; repayments are never spending.
 * Disputed expenses count, and are also totalled separately. The database
 * builds the numbers (`spending_report`, `spending_records`); this module
 * reads filters and writes the CSV.
 * Decisions: docs/specs/01-database-design.md ("Spec 5 decisions: spending reports").
 */

/** "2026-11": a calendar month, Household-local. */
export type Month = string;

export interface ReportFilters {
  /** First month, inclusive. */
  from: Month;
  /** Last month, inclusive. */
  to: Month;
  category: string | null;
  /** Expenses this Member paid or has a Share in. */
  member: string | null;
}

/** The longest range a report or export covers. Same as the database's. */
export const REPORT_MAX_MONTHS = 24;
/** Months in the default range, this one included. */
export const REPORT_DEFAULT_MONTHS = 6;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

function monthIndex(month: Month): number {
  const [, y, m] = MONTH.exec(month)!;
  return Number(y) * 12 + Number(m) - 1;
}

function monthFromIndex(index: number): Month {
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** Months between two months, both included. */
export function monthsBetween(from: Month, to: Month): number {
  return monthIndex(to) - monthIndex(from) + 1;
}

/** Every month from `from` to `to`, in order. */
export function monthRange(from: Month, to: Month): Month[] {
  const start = monthIndex(from);
  return Array.from({ length: Math.max(0, monthsBetween(from, to)) }, (_, i) => monthFromIndex(start + i));
}

/** "November 2026". */
export function monthLabel(month: Month): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** The first day of a month, as the database takes it. */
export function monthStart(month: Month): string {
  return `${month}-01`;
}

/**
 * The filters in a report's URL (`from`, `to`, `category`, `member`), with
 * the last six months as the default range. Refuses anything malformed rather
 * than guessing, so an export never covers something other than what was asked.
 */
export function reportFilters(
  params: URLSearchParams,
  today: string,
): { ok: true; filters: ReportFilters } | { ok: false } {
  const current = today.slice(0, 7);
  const to = params.get("to") || current;
  const from = params.get("from") || (MONTH.test(to) ? monthFromIndex(monthIndex(to) - REPORT_DEFAULT_MONTHS + 1) : "");
  if (!MONTH.test(from) || !MONTH.test(to)) return { ok: false };
  const span = monthsBetween(from, to);
  if (span < 1 || span > REPORT_MAX_MONTHS) return { ok: false };
  const category = params.get("category") || null;
  if (category !== null && !CATEGORIES.some((c) => c.value === category)) return { ok: false };
  const member = params.get("member") || null;
  return { ok: true, filters: { from, to, category, member } };
}

/** The filters as a query string, for links and the CSV address. */
/** The records behind a total: the report's filters, plus a Member drill-down kept apart when a Member filter is already set. */
export interface RecordsQuery {
  filters: ReportFilters;
  /** Within a Member filter, a second Member: only expenses both are part of (spending_records' p_also_member). */
  alsoMember: string | null;
}

/**
 * The records behind one Member's row: inside a report already filtered to a
 * Member, the drill-down narrows it (expenses both are part of) instead of
 * replacing it, so the records match the totals shown.
 */
export function memberDrill(filters: ReportFilters, memberId: string): RecordsQuery {
  if (filters.member === null || filters.member === memberId) return { filters: { ...filters, member: memberId }, alsoMember: null };
  return { filters, alsoMember: memberId };
}

export function reportQuery(filters: ReportFilters): string {
  const params = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.category) params.set("category", filters.category);
  if (filters.member) params.set("member", filters.member);
  return params.toString();
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/**
 * Starts a spreadsheet may read as a formula: a control character (tab, CR,
 * LF), or = + - @ (or their full-width forms) after any leading spaces.
 */
const FORMULA_START = /^(?:[\t\r\n]|\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/;

/**
 * One CSV field: text that starts like a formula gets a leading apostrophe
 * (so spreadsheets show it rather than run it), then fields with a comma,
 * quote or line break are quoted with inner quotes doubled (RFC 4180).
 */
export function csvCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** One CSV record, ended with CRLF. */
export function csvRow(cells: readonly string[]): string {
  return `${cells.map(csvCell).join(",")}\r\n`;
}

/** One expense behind a report, as `spending_records` returns it. */
export interface SpendingRecord {
  id: string;
  /** Household-local expense date, "2026-11-03". */
  spentOn: string;
  category: string;
  description: string;
  payerName: string;
  /** Minor units. */
  total: number;
  currency: string;
  /** An open Dispute. */
  disputed: boolean;
  /** Corrected at least once; the amounts are the corrected ones. */
  corrected: boolean;
  shares: { memberId: string; name: string; amount: number }[];
}

const HEADER = ["Date", "Month", "Category", "Description", "Paid by", "Amount", "Currency", "Shares", "Disputed", "Corrected", "Expense ID"];

export function spendingCsvHeader(): string {
  return csvRow(HEADER);
}

/** One expense as a CSV record. Amounts are plain numbers in major units ("1234.50"). */
export function spendingCsvLine(record: SpendingRecord): string {
  return csvRow([
    record.spentOn,
    record.spentOn.slice(0, 7),
    categoryLabel(record.category),
    record.description,
    record.payerName,
    amountInput(record.total, record.currency),
    record.currency,
    record.shares.map((s) => `${s.name} ${amountInput(s.amount, record.currency)}`).join("; "),
    record.disputed ? "yes" : "no",
    record.corrected ? "yes" : "no",
    record.id,
  ]);
}

/** "spending-2026-07-to-2026-12.csv". */
export function spendingCsvFilename(filters: ReportFilters): string {
  return `spending-${filters.from}-to-${filters.to}.csv`;
}

const REPORT_ERRORS: Record<string, string> = {
  pro_required: PRO_REQUIRED,
  not_allowed: `Only current Members can see this Household's spending. ${NOT_ALLOWED}`,
  invalid_report_filter: "Those filters don't work together. Pick up to 24 whole months, a category and a Member from the lists.",
  too_many_rows: "That's more than 10,000 expenses for one file. Pick a shorter range or a category, then export again.",
};

/** Why a report or export was refused, from its code. */
export function reportError(code: string): string {
  return REPORT_ERRORS[code] ?? "We couldn't load the spending report. Check your connection and try again.";
}

/**
 * Paged loading where only the latest run counts: `start(true)` begins again
 * from the first page (the report refreshed) and makes every earlier request
 * stale; `start(false)` continues the current run (Show more). Each returns
 * whether its response is still wanted when it arrives.
 */
export function pagedRuns() {
  let run = 0;
  return {
    start(fromFirstPage: boolean): () => boolean {
      if (fromFirstPage) run++;
      const mine = run;
      return () => mine === run;
    },
  };
}
