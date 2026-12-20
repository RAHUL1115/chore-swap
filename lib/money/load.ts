import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { Debt, LedgerEntry, PendingRepayment } from "@/lib/rules";
import { readAllPages } from "./pages";

/** How many recent expenses the screen lists at first (balances always use every item; open Disputes' expenses are always listed). */
export const EXPENSE_PAGE = 100;
/** How many closed repayments and Disputes the screen lists (open ones are always all read). */
export const HISTORY_PAGE = 50;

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

export type SettlementStatus = "pending" | "confirmed" | "rejected" | "cancelled";

/** A repayment: pending until the recipient confirms it (a Settlement) or rejects it. */
export interface SettlementView {
  id: string;
  payerId: string;
  recipientId: string;
  currency: string;
  amount: number;
  note: string | null;
  status: SettlementStatus;
  rejectReason: string | null;
  createdAt: string;
  resolvedAt: string | null;
  lastRemindedAt: string | null;
  /** Set on a leg of a simplified repayment: it changes only with it. */
  simplifiedId: string | null;
}

/**
 * A simplified repayment (Household Pro): the payer paid someone other than
 * whom they owed, settling its legs, the original debts, all at once when the
 * recipient confirms.
 */
export interface SimplifiedView {
  id: string;
  payerId: string;
  recipientId: string;
  currency: string;
  amount: number;
  status: SettlementStatus;
  rejectReason: string | null;
  createdAt: string;
  /** The debts it settles: each leg's payer owed its recipient. */
  legs: Debt[];
}

/** Why a pair is left out of simplified repayment suggestions. */
export type LeftOutReason = "former_member" | "pending" | "disputed";

/** What the suggestions are worked out from (Household Pro only). */
export interface SimplificationInput {
  /** Each pair's actionable debt that can be netted. */
  debts: Debt[];
  /** Pairs (or disputed amounts) left out, and why. */
  leftOut: { debtorId: string; creditorId: string; amount: number; disputed: number; reason: LeftOutReason }[];
}

export type DisputeStatus = "open" | "resolved" | "withdrawn" | "voided";

export interface DisputeView {
  id: string;
  expenseId: string;
  /** The disputing participant. */
  memberId: string;
  reason: string;
  /** The Payer's latest response. */
  response: string | null;
  status: DisputeStatus;
  /** The expense's version when it was opened: a later version means the Payer corrected it since. */
  expenseVersion: number;
  createdAt: string;
}

export interface MoneyData {
  currency: string;
  /** True once an expense (or a pending proposal) exists: the currency can't change. */
  currencyLocked: boolean;
  /** Members who can be participants now (active), for the expense form. */
  activeMemberIds: Set<string>;
  /** The most recent expenses, plus any older one with an open Dispute, newest first. */
  expenses: ExpenseView[];
  /** Older expenses exist beyond the listed ones. */
  moreExpenses: boolean;
  proposals: ProposalView[];
  ledger: LedgerEntry[];
  /** What each ledger item is, for the balances' source items. */
  sources: Map<string, { description: string; spentOn: string }>;
  /** Every pending repayment, then recent closed ones, newest first. */
  settlements: SettlementView[];
  /** The pending ones, for what can still be claimed (`repayable`). */
  pending: PendingRepayment[];
  /** Every open Dispute, then recent closed ones, newest first. */
  disputes: DisputeView[];
  /** Every pending simplified repayment, then recent closed ones, newest first. */
  simplified: SimplifiedView[];
  /** The input for simplified repayment suggestions: only read in a Pro Household. */
  simplification: SimplificationInput | null;
}

type Client = SupabaseClient<Database>;

interface StateJson {
  total: number;
  description: string;
  spent_on: string;
  shares: { member_id: string; amount: number }[];
}

export interface LoadMoneyOptions {
  /** A Former Member's limited view passes the Household's currency: they can't read the Household. */
  currency?: string;
  /** How many recent expenses to list (default EXPENSE_PAGE). */
  expenseLimit?: number;
  /** A Pro Household: also read what simplified repayment suggestions are worked out from. */
  pro?: boolean;
}

const EXPENSE_COLUMNS =
  "id, payer_id, currency, total_minor, category, description, spent_on, split, version, created_at, reversed_at, reversal_reason, expense_shares(member_id, amount_minor, position)";

/**
 * Everything the money screen shows for one Household, read under the
 * caller's row-level security. A Former Member's limited view passes the
 * Household's currency: they can't read the Household or its Members, only
 * their own open items. The ledger is read in full, page by page.
 */
export async function loadMoney(client: Client, householdId: string, options: LoadMoneyOptions = {}): Promise<MoneyData> {
  const known = options.currency === undefined ? undefined : { currency: options.currency };
  const expenseLimit = options.expenseLimit ?? EXPENSE_PAGE;
  const settlementColumns =
    "id, payer_id, recipient_id, currency, amount_minor, note, status, reject_reason, created_at, resolved_at, last_reminded_at, simplified_id";
  const simplifiedColumns =
    "id, payer_id, recipient_id, currency, amount_minor, status, reject_reason, created_at, settlements(payer_id, recipient_id, amount_minor, created_at, id)";
  const disputeColumns = "id, expense_id, member_id, reason, response, status, expense_version, created_at";
  const [
    household, members, expenses, proposals, ledger, anyExpense, pendingRows, settledRows, openDisputes, closedDisputes,
    pendingSimplified, closedSimplified, simplification,
  ] = await Promise.all([
    known
      ? Promise.resolve({ data: { currency: known.currency }, error: null })
      : client.from("households").select("currency").eq("id", householdId).single(),
    client.from("members").select("id, left_at").eq("household_id", householdId),
    client
      .from("expenses")
      .select(EXPENSE_COLUMNS)
      .eq("household_id", householdId)
      .order("spent_on", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .limit(expenseLimit + 1),
    client
      .from("expense_proposals")
      .select("id, expense_id, payer_id, currency, reason, proposal, created_at, expense_consents(member_id, amount_minor, decision)")
      .eq("household_id", householdId)
      .eq("status", "pending")
      .order("created_at"),
    readAllPages((from, to) =>
      client
        .from("ledger_entries")
        .select("source, source_id, debtor_id, creditor_id, amount_minor, occurred_on, disputed")
        .eq("household_id", householdId)
        .order("source")
        .order("source_id")
        .order("debtor_id")
        .range(from, to),
    ).then((data) => ({ data, error: null })),
    client.from("expenses").select("id").eq("household_id", householdId).limit(1),
    client
      .from("settlements")
      .select(settlementColumns)
      .eq("household_id", householdId)
      .eq("status", "pending")
      .order("created_at", { ascending: false }),
    client
      .from("settlements")
      .select(settlementColumns)
      .eq("household_id", householdId)
      .neq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(HISTORY_PAGE),
    client
      .from("disputes")
      .select(disputeColumns)
      .eq("household_id", householdId)
      .eq("status", "open")
      .order("created_at", { ascending: false }),
    client
      .from("disputes")
      .select(disputeColumns)
      .eq("household_id", householdId)
      .neq("status", "open")
      .order("created_at", { ascending: false })
      .limit(HISTORY_PAGE),
    client
      .from("simplified_repayments")
      .select(simplifiedColumns)
      .eq("household_id", householdId)
      .eq("status", "pending")
      .order("created_at", { ascending: false }),
    client
      .from("simplified_repayments")
      .select(simplifiedColumns)
      .eq("household_id", householdId)
      .neq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(HISTORY_PAGE),
    options.pro
      ? client.rpc("repayment_simplification", { p_household: householdId })
      : Promise.resolve({ data: null, error: null }),
  ]);
  for (const r of [
    household, members, expenses, proposals, ledger, anyExpense, pendingRows, settledRows, openDisputes, closedDisputes,
    pendingSimplified, closedSimplified, simplification,
  ])
    if (r.error) throw r.error;

  // Older expenses with an open Dispute are always listed: the Dispute still holds them out of balances.
  const listed = expenses.data!.slice(0, expenseLimit);
  const listedIds = new Set(listed.map((e) => e.id));
  const disputedIds = [...new Set(openDisputes.data!.map((d) => d.expense_id))].filter((id) => !listedIds.has(id));
  if (disputedIds.length > 0) {
    const older = await client.from("expenses").select(EXPENSE_COLUMNS).in("id", disputedIds);
    if (older.error) throw older.error;
    listed.push(...older.data);
  }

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

  const sources = new Map(listed.map((e) => [e.id, { description: e.description, spentOn: e.spent_on }]));
  const settlements: SettlementView[] = [...pendingRows.data!, ...settledRows.data!].map((st) => ({
    id: st.id,
    payerId: st.payer_id,
    recipientId: st.recipient_id,
    currency: st.currency,
    amount: st.amount_minor,
    note: st.note,
    status: st.status as SettlementStatus,
    rejectReason: st.reject_reason,
    createdAt: st.created_at,
    resolvedAt: st.resolved_at,
    lastRemindedAt: st.last_reminded_at,
    simplifiedId: st.simplified_id,
  }));
  const settlementLabel = (st: SettlementView) =>
    st.simplifiedId ? "Simplified repayment" : st.note ? `Repayment (${st.note})` : "Repayment";
  for (const st of settlements) sources.set(st.id, { description: settlementLabel(st), spentOn: st.createdAt.slice(0, 10) });
  // Confirmed Settlements older than the listed ones still count: label them too.
  const olderSettlements = ledger.data!.filter((l) => l.source === "settlement" && !sources.has(l.source_id));
  for (const l of olderSettlements) sources.set(l.source_id, { description: "Repayment", spentOn: l.occurred_on });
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
    moreExpenses: expenses.data!.length > expenseLimit,
    expenses: listed.map((e) => ({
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
    settlements,
    pending: pendingRows.data!.map((st) => ({ payerId: st.payer_id, recipientId: st.recipient_id, amount: st.amount_minor })),
    disputes: [...openDisputes.data!, ...closedDisputes.data!].map((d) => ({
      id: d.id,
      expenseId: d.expense_id,
      memberId: d.member_id,
      reason: d.reason,
      response: d.response,
      status: d.status as DisputeStatus,
      expenseVersion: d.expense_version,
      createdAt: d.created_at,
    })),
    simplified: [...pendingSimplified.data!, ...closedSimplified.data!].map((sr) => ({
      id: sr.id,
      payerId: sr.payer_id,
      recipientId: sr.recipient_id,
      currency: sr.currency,
      amount: sr.amount_minor,
      status: sr.status as SettlementStatus,
      rejectReason: sr.reject_reason,
      createdAt: sr.created_at,
      legs: [...sr.settlements]
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
        .map((l) => ({ debtorId: l.payer_id, creditorId: l.recipient_id, amount: l.amount_minor })),
    })),
    simplification: simplification.data ? simplificationInput(simplification.data) : null,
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

interface SimplificationJson {
  debts: { debtor_id: string; creditor_id: string; amount: number }[];
  left_out: { debtor_id: string; creditor_id: string; amount: number; disputed: number; reason: LeftOutReason }[];
}

function simplificationInput(json: unknown): SimplificationInput {
  const { debts, left_out } = json as SimplificationJson;
  return {
    debts: debts.map((d) => ({ debtorId: d.debtor_id, creditorId: d.creditor_id, amount: d.amount })),
    leftOut: left_out.map((l) => ({
      debtorId: l.debtor_id,
      creditorId: l.creditor_id,
      amount: l.amount,
      disputed: l.disputed,
      reason: l.reason,
    })),
  };
}
