import { describe, expect, it } from "vitest";
import { csvCell, csvRow, memberDrill, pagedRuns, reportError, reportFilters, spendingCsvHeader, spendingCsvLine } from "@/lib/money/report";

describe("CSV cells", () => {
  it("quotes fields with commas, quotes or line breaks, doubling inner quotes (RFC 4180)", () => {
    expect(csvCell("Milk")).toBe("Milk");
    expect(csvCell("Milk, eggs")).toBe('"Milk, eggs"');
    expect(csvCell('The "good" bread')).toBe('"The ""good"" bread"');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell("")).toBe("");
  });

  it("defuses text a spreadsheet would run as a formula", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe('"\'=HYPERLINK(""http://x"")"');
    expect(csvCell("+1 tip")).toBe("'+1 tip");
    expect(csvCell("-5 refund")).toBe("'-5 refund");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("\tTab")).toBe("'\tTab");
    expect(csvCell("\rCR")).toBe('"\'\rCR"');
    expect(csvCell("Dinner = fun")).toBe("Dinner = fun");
    expect(csvCell("  =1+2")).toBe("'  =1+2");
    expect(csvCell("\n=1+2")).toBe('"\'\n=1+2"');
    expect(csvCell("＝1+2")).toBe("'＝1+2");
    expect(csvCell("－5")).toBe("'－5");
  });

  it("joins a row with commas and ends it with CRLF", () => {
    expect(csvRow(["a", "b,c"])).toBe('a,"b,c"\r\n');
  });
});

describe("spending CSV lines", () => {
  const record = {
    id: "e1",
    spentOn: "2026-11-03",
    category: "groceries",
    description: "=cmd|' /C calc'!A0",
    payerName: "Asha",
    total: 123450,
    currency: "INR",
    disputed: true,
    corrected: false,
    shares: [
      { memberId: "a", name: "Asha", amount: 61725 },
      { memberId: "b", name: "Dev, Jr", amount: 61725 },
    ],
  };

  it("has date, month, currency and amount columns in major units", () => {
    expect(spendingCsvHeader()).toBe(
      "Date,Month,Category,Description,Paid by,Amount,Currency,Shares,Disputed,Corrected,Expense ID\r\n",
    );
    expect(spendingCsvLine(record)).toBe(
      `2026-11-03,2026-11,Groceries,'=cmd|' /C calc'!A0,Asha,1234.50,INR,"Asha 617.25; Dev, Jr 617.25",yes,no,e1\r\n`,
    );
  });

  it("writes amounts with the currency's own decimals", () => {
    expect(spendingCsvLine({ ...record, description: "Sushi", currency: "JPY", total: 1200, shares: [] })).toContain(
      ",1200,JPY,,",
    );
  });
});

describe("report filters", () => {
  const today = "2026-12-20";

  it("defaults to the last six months, this one included", () => {
    expect(reportFilters(new URLSearchParams(), today)).toEqual({
      ok: true,
      filters: { from: "2026-07", to: "2026-12", category: null, member: null },
    });
  });

  it("reads months, category and Member", () => {
    const params = new URLSearchParams({ from: "2026-01", to: "2026-03", category: "rent", member: "m1" });
    expect(reportFilters(params, today)).toEqual({
      ok: true,
      filters: { from: "2026-01", to: "2026-03", category: "rent", member: "m1" },
    });
  });

  it("refuses unknown categories, reversed or malformed months and more than 24 months", () => {
    expect(reportFilters(new URLSearchParams({ category: "crypto" }), today)).toEqual({ ok: false });
    expect(reportFilters(new URLSearchParams({ from: "2026-05", to: "2026-04" }), today)).toEqual({ ok: false });
    expect(reportFilters(new URLSearchParams({ from: "2026-13" }), today)).toEqual({ ok: false });
    expect(reportFilters(new URLSearchParams({ from: "2024-12", to: "2026-12" }), today)).toEqual({ ok: false });
    expect(reportFilters(new URLSearchParams({ from: "2025-01", to: "2026-12" }), today).ok).toBe(true);
  });
});

describe("report errors", () => {
  it("explains each refusal, and falls back for anything else", () => {
    expect(reportError("pro_required")).toMatch(/Household Pro/);
    expect(reportError("too_many_rows")).toMatch(/shorter range/);
    expect(reportError("invalid_report_filter")).toMatch(/filter/);
    expect(reportError("not_allowed")).toMatch(/Member/);
    expect(reportError("failed")).toMatch(/try again/);
  });
});

describe("a Member drill-down", () => {
  const filters = { from: "2026-10", to: "2026-12", category: "food", member: null };

  it("filters to the Member when the report has no Member filter", () => {
    expect(memberDrill(filters, "b")).toEqual({ filters: { ...filters, member: "b" }, alsoMember: null });
  });

  it("narrows an existing Member filter instead of replacing it", () => {
    expect(memberDrill({ ...filters, member: "a" }, "b")).toEqual({ filters: { ...filters, member: "a" }, alsoMember: "b" });
    expect(memberDrill({ ...filters, member: "a" }, "a")).toEqual({ filters: { ...filters, member: "a" }, alsoMember: null });
  });
});

describe("paged records", () => {
  it("drop a Show more answer that arrives after the report started again", () => {
    const runs = pagedRuns();
    const first = runs.start(true);
    const more = runs.start(false);
    expect(more()).toBe(true);
    const refreshed = runs.start(true);
    expect(first()).toBe(false);
    expect(more()).toBe(false);
    expect(refreshed()).toBe(true);
  });
});
