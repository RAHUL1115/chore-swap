/**
 * Spending reports and CSV (spec 5, S5-T7), through supabase-js as signed-in
 * test Accounts: monthly, category and Member totals after corrections,
 * reversals, repayments and a Dispute; the records behind them page by page;
 * a multi-page CSV that reconciles with the monthly totals; Household Pro
 * gating, two Households on one Account and a Former Member.
 * Decisions: docs/specs/01-database-design.md ("Spec 5 decisions: spending reports").
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportSpendingCsv, loadSpendingRecords, loadSpendingReport, type RecordCursor } from "@/lib/money/report-data";
import type { ReportFilters, SpendingRecord } from "@/lib/money/report";
import { grantPro } from "../helpers/pro";
import { adminClient, createTestAccount, deleteTestAccounts, serverToday, type TestAccount } from "../helpers/supabase";

const createdHouseholds: string[] = [];
const today = serverToday();

function monthsAgo(n: number): string {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
}
const [twoAgo, lastMonth, thisMonth] = [monthsAgo(2), monthsAgo(1), monthsAgo(0)];
const range: ReportFilters = { from: twoAgo, to: thisMonth, category: null, member: null };

interface Housemate {
  account: TestAccount;
  member: string;
}

async function memberId(account: TestAccount, household: string): Promise<string> {
  const { data, error } = await adminClient()
    .from("members")
    .select("id")
    .eq("household_id", household)
    .eq("account_id", account.id)
    .single();
  expect(error).toBeNull();
  return data!.id;
}

async function createHousehold(name: string, accounts: TestAccount[]): Promise<{ id: string; people: Housemate[] }> {
  const { data: id, error } = await accounts[0].client.rpc("create_household", { p_name: name });
  expect(error).toBeNull();
  createdHouseholds.push(id as string);
  const people: Housemate[] = [{ account: accounts[0], member: await memberId(accounts[0], id as string) }];
  for (const account of accounts.slice(1)) {
    const invite = await accounts[0].client.rpc("create_invite", { p_actor: people[0].member, p_email: account.email });
    expect(invite.error).toBeNull();
    const joined = await account.client.rpc("accept_invite", { p_token: (invite.data as { token: string }).token });
    expect(joined.error).toBeNull();
    people.push({ account, member: await memberId(account, id as string) });
  }
  return { id: id as string, people };
}

async function record(who: Housemate, total: number, category: string, description: string, participants: string[]) {
  const { data, error } = await who.account.client.rpc("record_expense", {
    p_actor: who.member,
    p_total: total,
    p_category: category,
    p_description: description,
    p_spent_on: today,
    p_today: today,
    p_split: "equal",
    p_participants: participants,
    p_amounts: null,
    p_currency: "INR",
  });
  expect(error).toBeNull();
  return (data as { expense_id: string }).expense_id;
}

/** Arrange only: moves an expense into an earlier month (backdating through the app needs later joiners' consent). */
async function dateBack(expense: string, month: string) {
  const { error } = await adminClient().from("expenses").update({ spent_on: `${month}-15` }).eq("id", expense);
  expect(error).toBeNull();
}

function ok(result: { error: { message: string } | null }) {
  expect(result.error).toBeNull();
}

/** Parses RFC 4180 CSV (quoted fields may hold commas, quotes and line breaks). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    }
    else if (c === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else cell += c;
  }
  return rows;
}

describe("spending reports and CSV", () => {
  let asha: TestAccount;
  let ben: TestAccount;
  let cai: TestAccount;
  let flat: { id: string; people: Housemate[] };
  let free: { id: string; people: Housemate[] };
  let [a, b, c] = ["", "", ""];
  const formula = '=HYPERLINK("http://evil.example","Bus")';

  beforeAll(async () => {
    [asha, ben, cai] = await Promise.all([createTestAccount("Asha"), createTestAccount("Ben"), createTestAccount("Cai")]);
    flat = await createHousehold("Report flat", [asha, ben, cai]);
    [a, b, c] = flat.people.map((p) => p.member);
    await grantPro(flat.id);
    // Asha's second Household: free, with spending of its own.
    free = await createHousehold("Free flat", [asha]);
    await record(free.people[0], 77700, "groceries", "Other Household's shop", [free.people[0].member]);

    const [pa, pb, pc] = flat.people;
    await dateBack(await record(pa, 90000, "groceries", "Big shop", [a, b, c]), twoAgo);
    await dateBack(await record(pb, 60000, "rent", "Rent share", [a, b]), lastMonth);

    // A correction: 300 food becomes 450 other.
    const dinner = await record(pc, 30000, "food", "Dinner", [a, b, c]);
    ok(
      await cai.client.rpc("edit_expense", {
        p_actor: c, p_expense: dinner, p_version: 1, p_total: 45000, p_category: "other", p_description: "Dinner",
        p_spent_on: today, p_split: "equal", p_participants: [a, b, c], p_amounts: null, p_today: today,
        p_reason: "Forgot dessert",
      }),
    );
    // A reversal: never spending.
    const bill = await record(pa, 100000, "utilities", "Wrong bill", [a, b]);
    ok(await asha.client.rpc("reverse_expense", { p_actor: a, p_expense: bill, p_version: 1, p_reason: "Duplicate" }));
    // A disputed expense with a description a spreadsheet would run.
    const bus = await record(pb, 20000, "transport", formula, [a, b]);
    ok(await asha.client.rpc("open_dispute", { p_actor: a, p_expense: bus, p_reason: "I walked" }));
    // A confirmed repayment: never spending.
    const repayment = await cai.client.rpc("record_repayment", { p_actor: c, p_recipient: a, p_amount: 10000, p_note: null });
    ok(repayment);
    ok(await asha.client.rpc("confirm_repayment", { p_actor: a, p_repayment: repayment.data as string }));
  });

  afterAll(async () => {
    if (createdHouseholds.length) await adminClient().from("households").delete().in("id", createdHouseholds);
    await deleteTestAccounts();
  });

  it("totals each Household-local month, counting corrections as they stand and disputed amounts apart", async () => {
    const result = await loadSpendingReport(ben.client, flat.id, range);
    expect(result.ok && result.report.months).toEqual([
      { month: twoAgo, currency: "INR", total: 90000, disputed: 0, count: 1 },
      { month: lastMonth, currency: "INR", total: 60000, disputed: 0, count: 1 },
      { month: thisMonth, currency: "INR", total: 65000, disputed: 20000, count: 2 },
    ]);
    expect(result.ok && result.report.totals).toEqual([{ currency: "INR", total: 215000, disputed: 20000, count: 4 }]);
  });

  it("totals categories, the corrected category included and the reversed one gone", async () => {
    const result = await loadSpendingReport(cai.client, flat.id, range);
    expect(result.ok && result.report.categories.map((r) => [r.category, r.total, r.disputed])).toEqual([
      ["groceries", 90000, 0],
      ["rent", 60000, 0],
      ["other", 45000, 0],
      ["transport", 20000, 20000],
    ]);
  });

  it("shows what each Member paid apart from the Shares allocated to them", async () => {
    const result = await loadSpendingReport(asha.client, flat.id, range);
    expect(result.ok && result.report.members.map((r) => [r.name, r.paid, r.allocated, r.disputedPaid, r.disputedAllocated])).toEqual([
      ["Asha", 90000, 85000, 0, 10000],
      ["Ben", 80000, 85000, 20000, 10000],
      ["Cai", 45000, 45000, 0, 0],
    ]);
  });

  it("filters by category and by Member, and drills down to the records behind a total", async () => {
    const rent = await loadSpendingReport(ben.client, flat.id, { ...range, category: "rent" });
    expect(rent.ok && rent.report.totals.map((t) => t.total)).toEqual([60000]);

    const caiOnly = await loadSpendingRecords(ben.client, flat.id, { ...range, member: c });
    expect(caiOnly.ok && caiOnly.records.map((r) => r.description)).toEqual(["Big shop", "Dinner"]);

    const month = await loadSpendingRecords(ben.client, flat.id, { ...range, from: thisMonth, to: thisMonth });
    expect(month.ok && month.records.map((r) => [r.description, r.total, r.disputed, r.corrected])).toEqual([
      ["Dinner", 45000, false, true],
      [formula, 20000, true, false],
    ]);
  });

  it("pages the records in a stable order without gaps or repeats", async () => {
    const seen: SpendingRecord[] = [];
    let after: RecordCursor | null = null;
    let pages = 0;
    do {
      const page = await loadSpendingRecords(asha.client, flat.id, range, { after, limit: 1 });
      if (!page.ok) throw new Error(page.code);
      seen.push(...page.records);
      after = page.next;
      pages++;
    } while (after);
    expect(pages).toBe(4);
    expect(seen.map((r) => r.description)).toEqual(["Big shop", "Rent share", "Dinner", formula]);
  });

  it("exports a multi-page CSV that reconciles with the monthly totals, with formulas defused", async () => {
    const report = await loadSpendingReport(asha.client, flat.id, range);
    const exported = await exportSpendingCsv(asha.client, flat.id, range);
    if (!exported.ok || !report.ok) throw new Error("export failed");
    expect(exported.rows).toBe(4);
    expect(exported.csv.startsWith("\uFEFFDate,Month,")).toBe(true);

    const [header, ...rows] = parseCsv(exported.csv.slice(1));
    const col = (name: string) => header.indexOf(name);
    const byMonth = new Map<string, number>();
    for (const row of rows) {
      expect(row[col("Currency")]).toBe("INR");
      const minor = Math.round(Number(row[col("Amount")]) * 100);
      byMonth.set(row[col("Month")], (byMonth.get(row[col("Month")]) ?? 0) + minor);
    }
    expect(Object.fromEntries(byMonth)).toEqual(Object.fromEntries(report.report.months.map((m) => [m.month, m.total])));

    const bus = rows.find((r) => r[col("Category")] === "Transport")!;
    expect(bus[col("Description")]).toBe(`'${formula}`);
    expect(bus[col("Disputed")]).toBe("yes");
    expect(exported.csv).not.toContain("Other Household");
    expect(exported.csv).not.toContain("Wrong bill");
  });

  it("drills down to a Member within a Member filter: expenses both are part of", async () => {
    const both = await loadSpendingRecords(ben.client, flat.id, { ...range, member: c }, { alsoMember: b });
    expect(both.ok && both.records.map((r) => r.description)).toEqual(["Big shop", "Dinner"]);
  });

  it("refuses more rows than an export may hold instead of cutting them off", async () => {
    expect(await exportSpendingCsv(asha.client, flat.id, range, { maxRows: 3 })).toEqual({
      ok: false,
      code: "too_many_rows",
    });
  });

  it("is Household Pro only, per Household: the same Account's free Household is refused", async () => {
    const report = await loadSpendingReport(asha.client, free.id, range);
    expect(report).toEqual({ ok: false, code: "pro_required" });
    expect(await exportSpendingCsv(asha.client, free.id, range)).toEqual({ ok: false, code: "pro_required" });
  });

  it("never shows a Household to someone outside it", async () => {
    expect(await loadSpendingReport(ben.client, free.id, range)).toEqual({ ok: false, code: "not_allowed" });
    expect(await loadSpendingRecords(ben.client, free.id, range)).toEqual({ ok: false, code: "not_allowed" });
  });

  it("refuses malformed filters", async () => {
    expect(await loadSpendingReport(asha.client, flat.id, { ...range, from: monthsAgo(24) })).toEqual({
      ok: false,
      code: "invalid_report_filter",
    });
    expect(await loadSpendingReport(asha.client, flat.id, { ...range, member: free.people[0].member })).toEqual({
      ok: false,
      code: "invalid_report_filter",
    });
    const tooBig = await asha.client.rpc("spending_records", {
      p_household: flat.id, p_from: `${twoAgo}-01`, p_to: `${thisMonth}-01`, p_limit: 501,
    });
    expect(tooBig.error?.message).toBe("invalid_report_filter");
  });

  it("gives a Former Member nothing", async () => {
    const { error } = await adminClient().from("members").update({ left_at: new Date().toISOString(), left_reason: "left" }).eq("id", c);
    expect(error).toBeNull();
    expect(await loadSpendingReport(cai.client, flat.id, range)).toEqual({ ok: false, code: "not_allowed" });
    // Their history stays in the others' report.
    const report = await loadSpendingReport(asha.client, flat.id, range);
    expect(report.ok && report.report.members.find((m) => m.memberId === c)).toMatchObject({ former: true, paid: 45000 });
  });
});

describe("CSV export while expenses change", () => {
  let owner: TestAccount;
  let flat: { id: string; people: Housemate[] };

  beforeAll(async () => {
    owner = await createTestAccount("Race owner");
    flat = await createHousehold("Race report flat", [owner]);
    await grantPro(flat.id);
    // Equal-value expenses on the same day: their order is only (created_at, id).
    for (let i = 0; i < 6; i++) await record(flat.people[0], 10000, "food", `Lunch ${i}`, [flat.people[0].member]);
  });

  afterAll(async () => {
    if (createdHouseholds.length) await adminClient().from("households").delete().in("id", createdHouseholds);
    await deleteTestAccounts();
  });

  it("reads every row from one snapshot: an expense moved mid-export is neither repeated nor lost", async () => {
    const { data: rows } = await adminClient().from("expenses").select("id, created_at").eq("household_id", flat.id).order("created_at");
    const calls: string[] = [];
    // Between any two reads, move the first exported expense after the last and the last before the first
    // (equal values, same month): page-by-page reading would repeat one and lose the other.
    const racing = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push(fn);
        const result = await owner.client.rpc(fn, args);
        const [first, last] = [rows![0], rows![rows!.length - 1]];
        await adminClient().from("expenses").update({ created_at: new Date(Date.parse(last.created_at) + 1000).toISOString() }).eq("id", first.id);
        await adminClient().from("expenses").update({ created_at: new Date(Date.parse(first.created_at) - 1000).toISOString() }).eq("id", last.id);
        return result;
      },
    } as unknown as SupabaseClient;
    const exported = await exportSpendingCsv(racing, flat.id, range);
    if (!exported.ok) throw new Error(exported.code);
    expect(calls).toEqual(["spending_export"]);
    const lines = exported.csv.slice(1).trim().split("\r\n").slice(1);
    expect(lines).toHaveLength(6);
    expect(new Set(lines.map((l) => /Lunch \d/.exec(l)![0])).size).toBe(6);
    expect(exported.rows).toBe(6);
  });
});

describe("spending reports in a Demo household", () => {
  let owner: TestAccount;
  let demo: string;

  beforeAll(async () => {
    owner = await createTestAccount("Demo owner");
    const { data, error } = await owner.client.rpc("create_my_demo", { p_today: today });
    expect(error).toBeNull();
    demo = data as string;
  });

  afterAll(async () => {
    await deleteTestAccounts();
  });

  it("explores reports like Pro", async () => {
    const result = await loadSpendingReport(owner.client, demo, { from: monthsAgo(1), to: thisMonth, category: null, member: null });
    expect(result.ok).toBe(true);
  });
});
