import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getHouseholdPro } from "@/lib/pro/server";
import { reportError, reportFilters, spendingCsvFilename } from "@/lib/money/report";
import { exportSpendingCsv } from "@/lib/money/report-data";
import { countProEvent } from "@/lib/pro/events-server";

/**
 * GET /h/<id>/money/reports/csv?from=YYYY-MM&to=YYYY-MM[&category=][&member=]:
 * the spending report's expenses as CSV (Household Pro). Checked here for the
 * signed-in Account, and again by the database function behind it; only this
 * Household's own expenses, never payment data.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/h/[householdId]/money/reports/csv">) {
  const { householdId } = await ctx.params;
  const parsed = reportFilters(request.nextUrl.searchParams, new Date().toISOString().slice(0, 10));
  if (!parsed.ok) return text(400, reportError("invalid_report_filter"));

  const supabase = await createClient();
  const pro = await getHouseholdPro(supabase, householdId);
  if (!pro.pro) return text(403, reportError("pro_required"));

  const result = await exportSpendingCsv(supabase, householdId, parsed.filters);
  if (!result.ok) {
    const status = { not_allowed: 403, pro_required: 403, invalid_report_filter: 400, too_many_rows: 422, failed: 500 }[result.code];
    return text(status, reportError(result.code));
  }
  countProEvent("csv_export", { demo: pro.checkout === "demo" });
  return new Response(result.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${spendingCsvFilename(parsed.filters)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function text(status: number, message: string) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}
