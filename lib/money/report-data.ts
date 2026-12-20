import type { SupabaseClient } from "@supabase/supabase-js";
import { errorCode } from "@/lib/errors/codes";
import { monthStart, spendingCsvHeader, spendingCsvLine, type ReportFilters, type SpendingRecord } from "./report";

/**
 * Reads spending reports from the database (`spending_report`,
 * `spending_records`), which checks the caller is a current Member of a
 * Household with Pro. Works with the browser client and the server's.
 */

export interface MoneyTotal {
  currency: string;
  /** Minor units, disputed expenses included. */
  total: number;
  /** The part of `total` from disputed expenses. */
  disputed: number;
  count: number;
}

export interface SpendingReport {
  months: (MoneyTotal & { month: string })[];
  categories: (MoneyTotal & { category: string })[];
  members: {
    memberId: string;
    name: string;
    former: boolean;
    currency: string;
    paid: number;
    allocated: number;
    disputedPaid: number;
    disputedAllocated: number;
  }[];
  totals: MoneyTotal[];
}

/** Where the next page starts: the last row's ordering key. */
export interface RecordCursor {
  spentOn: string;
  createdAt: string;
  id: string;
}

export type ReportFailure = "not_allowed" | "pro_required" | "invalid_report_filter" | "failed";

function failure(error: { message: string }): ReportFailure {
  const code = errorCode(error);
  return code === "not_allowed" || code === "pro_required" || code === "invalid_report_filter" ? code : "failed";
}

function filterArgs(householdId: string, filters: ReportFilters) {
  return {
    p_household: householdId,
    p_from: monthStart(filters.from),
    p_to: monthStart(filters.to),
    p_category: filters.category,
    p_member: filters.member,
  };
}

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0);

function total(row: Row): MoneyTotal {
  return { currency: String(row.currency), total: num(row.total), disputed: num(row.disputed), count: num(row.count) };
}

export async function loadSpendingReport(
  client: SupabaseClient,
  householdId: string,
  filters: ReportFilters,
): Promise<{ ok: true; report: SpendingReport } | { ok: false; code: ReportFailure }> {
  const { data, error } = await client.rpc("spending_report", filterArgs(householdId, filters));
  if (error) return { ok: false, code: failure(error) };
  const raw = data as Record<string, Row[]>;
  return {
    ok: true,
    report: {
      months: raw.months.map((r) => ({ ...total(r), month: String(r.month) })),
      categories: raw.categories.map((r) => ({ ...total(r), category: String(r.category) })),
      members: raw.members.map((r) => ({
        memberId: String(r.member_id),
        name: String(r.name),
        former: Boolean(r.former),
        currency: String(r.currency),
        paid: num(r.paid),
        allocated: num(r.allocated),
        disputedPaid: num(r.disputed_paid),
        disputedAllocated: num(r.disputed_allocated),
      })),
      totals: raw.totals.map(total),
    },
  };
}

function recordFromRow(r: Row): SpendingRecord {
  return {
    id: String(r.id),
    spentOn: String(r.spent_on),
    category: String(r.category),
    description: String(r.description),
    payerName: String(r.payer_name),
    total: num(r.total),
    currency: String(r.currency),
    disputed: Boolean(r.disputed),
    corrected: Boolean(r.corrected),
    shares: (r.shares as Row[]).map((s) => ({ memberId: String(s.member_id), name: String(s.name), amount: num(s.amount) })),
  };
}

/** The largest page `spending_records` returns. */
export const RECORDS_MAX_PAGE = 500;

/** One page of the expenses behind a report, oldest first. */
export async function loadSpendingRecords(
  client: SupabaseClient,
  householdId: string,
  filters: ReportFilters,
  { after = null, limit = 100 }: { after?: RecordCursor | null; limit?: number } = {},
): Promise<{ ok: true; records: SpendingRecord[]; next: RecordCursor | null } | { ok: false; code: ReportFailure }> {
  const { data, error } = await client.rpc("spending_records", {
    ...filterArgs(householdId, filters),
    p_after_spent_on: after?.spentOn ?? null,
    p_after_created_at: after?.createdAt ?? null,
    p_after_id: after?.id ?? null,
    p_limit: limit,
  });
  if (error) return { ok: false, code: failure(error) };
  const raw = data as { rows: Row[]; next: Row | null };
  return {
    ok: true,
    records: raw.rows.map(recordFromRow),
    next: raw.next ? { spentOn: String(raw.next.spent_on), createdAt: String(raw.next.created_at), id: String(raw.next.id) } : null,
  };
}

/** The most rows one CSV export holds; past it, the export asks for a narrower filter instead of cutting rows off. */
export const CSV_MAX_ROWS = 10_000;

export type CsvExport =
  | { ok: true; csv: string; rows: number }
  | { ok: false; code: ReportFailure | "too_many_rows" };

/**
 * The CSV of every expense a report covers, read page by page (each page at
 * most RECORDS_MAX_PAGE rows) in the report's stable order. Starts with a
 * UTF-8 byte order mark so spreadsheets read names and currency symbols right.
 */
export async function exportSpendingCsv(
  client: SupabaseClient,
  householdId: string,
  filters: ReportFilters,
  { pageSize = RECORDS_MAX_PAGE, maxRows = CSV_MAX_ROWS }: { pageSize?: number; maxRows?: number } = {},
): Promise<CsvExport> {
  let csv = `\uFEFF${spendingCsvHeader()}`;
  let rows = 0;
  let after: RecordCursor | null = null;
  do {
    const page = await loadSpendingRecords(client, householdId, filters, { after, limit: pageSize });
    if (!page.ok) return page;
    rows += page.records.length;
    if (rows > maxRows) return { ok: false, code: "too_many_rows" };
    for (const record of page.records) csv += spendingCsvLine(record);
    after = page.next;
  } while (after);
  return { ok: true, csv, rows };
}
