import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { LedgerEntry } from "@/lib/rules";

/** How many recent expenses the screen lists (balances always use every open item). */
export const EXPENSE_PAGE = 100;

export interface ExpenseView {
  id: string;
  payerId: string;
  currency: string;
  total: number;
  category: string;
  description: string;
  spentOn: string;
  split: "equal" | "exact";
  version: number;
  createdAt: string;
  reversedAt: string | null;
  reversalReason: string | null;
  /** In joining order. */
  shares: { memberId: string; amount: number }[];
}

export interface ProposalView {
  id: string;
  expenseId: string | null;
  payerId: string;
  currency: string;
  reason: string | null;
  total: number;
  description: string;
  spentOn: string;
  shares: { memberId: string; amount: number }[];
  consents: { memberId: string; amount: number; decision: "accepted" | "declined" | null }[];
}

export interface MoneyData {
  currency: string;
  /** True once an expense (or a pending proposal) exists: the currency can't change. */
  currencyLocked: boolean;
  /** Members who can be participants now (active), for the expense form. */
  activeMemberIds: Set<string>;
  expenses: ExpenseView[];
  proposals: ProposalView[];
  ledger: LedgerEntry[];
  /** What each ledger item is, for the balances' source items. */
  sources: Map<string, { description: string; spentOn: string }>;
}

type Client = SupabaseClient<Database>;

interface StateJson {
  total: number;
  description: string;
  spent_on: string;
  shares: { member_id: string; amount: number }[];
}

/** Everything the money screen shows for one Household, read under the caller's row-level security. */
export async function loadMoney(client: Client, householdId: string): Promise<MoneyData> {
  const [household, members, expenses, proposals, ledger, anyExpense] = await Promise.all([
    client.from("households").select("currency").eq("id", householdId).single(),
    client.from("members").select("id, left_at").eq("household_id", householdId),
    client
      .from("expenses")
      .select(
        "id, payer_id, currency, total_minor, category, description, spent_on, split, version, created_at, reversed_at, reversal_reason, expense_shares(member_id, amount_minor, position)",
      )
      .eq("household_id", householdId)
      .order("spent_on", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(EXPENSE_PAGE),
    client
      .from("expense_proposals")
      .select("id, expense_id, payer_id, currency, reason, proposal, created_at, expense_consents(member_id, amount_minor, decision)")
      .eq("household_id", householdId)
      .eq("status", "pending")
      .order("created_at"),
    client
      .from("ledger_entries")
      .select("source, source_id, debtor_id, creditor_id, amount_minor, occurred_on, disputed")
      .eq("household_id", householdId),
    client.from("expenses").select("id").eq("household_id", householdId).limit(1),
  ]);
  for (const r of [household, members, expenses, proposals, ledger, anyExpense]) if (r.error) throw r.error;

  const proposalViews: ProposalView[] = proposals.data!.map((p) => {
    const state = p.proposal as unknown as StateJson;
    return {
      id: p.id,
      expenseId: p.expense_id,
      payerId: p.payer_id,
      currency: p.currency,
      reason: p.reason,
      total: state.total,
      description: state.description,
      spentOn: state.spent_on,
      shares: state.shares.map((s) => ({ memberId: s.member_id, amount: s.amount })),
      consents: p.expense_consents.map((c) => ({
        memberId: c.member_id,
        amount: c.amount_minor,
        decision: c.decision as "accepted" | "declined" | null,
      })),
    };
  });

  const sources = new Map(expenses.data!.map((e) => [e.id, { description: e.description, spentOn: e.spent_on }]));
  const missing = [...new Set(ledger.data!.map((l) => l.source_id).filter((id) => !sources.has(id)))];
  if (missing.length > 0) {
    const older = await client.from("expenses").select("id, description, spent_on").in("id", missing);
    if (older.error) throw older.error;
    for (const e of older.data) sources.set(e.id, { description: e.description, spentOn: e.spent_on });
  }

  return {
    sources,
    currency: household.data!.currency,
    currencyLocked: anyExpense.data!.length > 0 || proposalViews.length > 0,
    activeMemberIds: new Set(members.data!.filter((m) => m.left_at === null).map((m) => m.id)),
    expenses: expenses.data!.map((e) => ({
      id: e.id,
      payerId: e.payer_id,
      currency: e.currency,
      total: e.total_minor,
      category: e.category,
      description: e.description,
      spentOn: e.spent_on,
      split: e.split as "equal" | "exact",
      version: e.version,
      createdAt: e.created_at,
      reversedAt: e.reversed_at,
      reversalReason: e.reversal_reason,
      shares: [...e.expense_shares]
        .sort((a, b) => a.position - b.position)
        .map((s) => ({ memberId: s.member_id, amount: s.amount_minor })),
    })),
    proposals: proposalViews,
    ledger: ledger.data!.map((l) => ({
      source: l.source ?? "expense",
      sourceId: l.source_id,
      debtorId: l.debtor_id,
      creditorId: l.creditor_id,
      amount: l.amount_minor,
      occurredOn: l.occurred_on,
      disputed: l.disputed ?? false,
    })),
  };
}
