"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Field } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";
import { button } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import { shortDate } from "@/lib/board/weeks";
import { amountInput, formatMoney, parseAmount, settlementActionError } from "@/lib/money";
import type { DisputeView, ExpenseView, MoneyData, SettlementView } from "@/lib/money/load";

/**
 * Repayments and Disputes on the money screen. A repayment is pending until
 * the Member who received it confirms it; only then does it count. A Dispute
 * keeps its expense out of the actionable balance until the Member who
 * opened it says it's resolved or withdraws it.
 */

type Rpc = (client: ReturnType<typeof createClient>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** Runs a repayment or Dispute action and reports it in a toast. Returns whether it worked. */
export function useMoneyAction(onDone: () => void) {
  const { show } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  async function run(key: string, call: Rpc, done: (data: unknown) => string): Promise<boolean> {
    setBusy(key);
    const { data, error } = await call(createClient());
    setBusy(null);
    onDone();
    if (error) {
      show({ tone: "error", text: settlementActionError(error) });
      return false;
    }
    show({ text: done(data) });
    return true;
  }
  return { busy, run };
}

const STATUS_TEXT: Record<string, string> = {
  confirmed: "It was already confirmed.",
  rejected: "It was already rejected.",
  cancelled: "It was withdrawn.",
  resolved: "It was already resolved.",
  withdrawn: "It was already withdrawn.",
  voided: "The expense was reversed, so the Dispute is closed.",
};

/** The toast for a {status} result: `fresh` when this action did it, else what had already happened. */
export function statusText(data: unknown, wanted: string, fresh: string): string {
  const status = (data as { status?: string } | null)?.status;
  return status === wanted ? fresh : (STATUS_TEXT[status ?? ""] ?? fresh);
}

export function RepaymentPanel({
  target,
  actorId,
  currency,
  onClose,
  onRecorded,
}: {
  /** Whom to repay and the suggested amount (what can still be claimed). */
  target: { recipientId: string; recipientName: string; suggested: number } | null;
  actorId: string;
  currency: string;
  onClose: () => void;
  onRecorded: () => void;
}) {
  const [amountText, setAmountText] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [shownFor, setShownFor] = useState<typeof target>(null);
  if (target !== shownFor) {
    setShownFor(target);
    setAmountText(target ? amountInput(target.suggested, currency) : "");
    setNote("");
    setError(undefined);
  }

  async function save() {
    if (!target) return;
    const amount = parseAmount(amountText, currency);
    if (amount === null) {
      setError("Enter an amount above zero, like 250 or 99.50.");
      return;
    }
    if (amount > target.suggested) {
      setError(`You can record up to ${formatMoney(target.suggested, currency)}: what you owe now, less repayments waiting for confirmation.`);
      return;
    }
    setBusy(true);
    const { error: failed } = await createClient().rpc("record_repayment", {
      p_actor: actorId,
      p_recipient: target.recipientId,
      p_amount: amount,
      p_note: note.trim() || null,
    });
    setBusy(false);
    if (failed) {
      setError(settlementActionError(failed));
      return;
    }
    onRecorded();
  }

  return (
    <Panel
      open={target !== null}
      title={target ? `Repay ${target.recipientName}` : "Repay"}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={button.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={button.primary} onClick={() => void save()} disabled={busy}>
            {busy ? "Saving…" : "Record repayment"}
          </button>
        </>
      }
    >
      {target && (
        <div className="flex flex-col gap-4">
          <p>
            Record money you&apos;ve already paid {target.recipientName}. It counts once they confirm they received it. Pay
            part now and the rest later if you like.
          </p>
          <Field
            id="repayment-amount"
            label="Amount"
            inputMode="decimal"
            autoComplete="off"
            data-autofocus=""
            hint={`Up to ${formatMoney(target.suggested, currency)}.`}
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            error={error}
          />
          <Field
            id="repayment-note"
            label="Note (optional)"
            maxLength={200}
            autoComplete="off"
            placeholder="Bank transfer"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      )}
    </Panel>
  );
}

/** A panel asking for one short text: a Dispute's reason, the Payer's response, why a repayment is rejected. */
export function TextPanel({
  open,
  title,
  intro,
  label,
  placeholder,
  hint,
  action,
  danger = false,
  optional = false,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  intro: React.ReactNode;
  label: string;
  placeholder: string;
  hint: string;
  action: string;
  danger?: boolean;
  optional?: boolean;
  onClose: () => void;
  /** Returns an error message, or nothing when done. */
  onSubmit: (text: string) => Promise<string | undefined>;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    setText("");
    setError(undefined);
  }

  async function submit() {
    if (!optional && !text.trim()) {
      setError("Say why, in up to 200 characters.");
      return;
    }
    setBusy(true);
    const failed = await onSubmit(text.trim());
    setBusy(false);
    setError(failed);
  }

  return (
    <Panel
      open={open}
      title={title}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={button.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={danger ? button.danger : button.primary} onClick={() => void submit()} disabled={busy}>
            {action}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div>{intro}</div>
        <Field
          id="money-text"
          label={label}
          maxLength={200}
          autoComplete="off"
          data-autofocus=""
          placeholder={placeholder}
          hint={hint}
          value={text}
          onChange={(e) => setText(e.target.value)}
          error={error}
        />
      </div>
    </Panel>
  );
}

/** Pending repayments to answer or chase, then recent ones. */
export function Repayments({
  data,
  me,
  name,
  onChanged,
}: {
  data: MoneyData;
  me: string | null;
  name: (id: string) => string;
  onChanged: () => void;
}) {
  const { busy, run } = useMoneyAction(onChanged);
  const [rejecting, setRejecting] = useState<SettlementView | null>(null);
  // Legs of a simplified repayment are shown, and answered, with it.
  const repayments = data.settlements.filter((s) => s.simplifiedId === null);
  if (repayments.length === 0) return null;
  const money = (s: SettlementView) => formatMoney(s.amount, s.currency);
  const who = (id: string) => (id === me ? "you" : name(id));

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">Repayments</h2>
      <ul className="divide-y divide-line rounded-lg bg-surface inset-shadow-ring">
        {repayments.map((s) => {
          const pending = s.status === "pending";
          const toMe = pending && s.recipientId === me;
          const fromMe = pending && s.payerId === me;
          return (
            <li key={s.id} className={`flex flex-col gap-2 px-4 py-3 ${toMe ? "bg-primary-tint" : ""}`}>
              <p>
                <strong>{s.payerId === me ? "You" : name(s.payerId)}</strong> repaid <strong>{who(s.recipientId)}</strong>{" "}
                <strong className="tabular-nums">{money(s)}</strong>
                {s.note && <span className="text-muted"> ({s.note})</span>}
                <span className="text-sm text-muted"> · {shortDate(s.createdAt.slice(0, 10))}</span>
              </p>
              <p className="text-sm text-muted">
                {pending
                  ? toMe
                    ? "Did you receive it? It counts only once you confirm."
                    : `Waiting for ${who(s.recipientId)} to confirm. It doesn't count until then.${
                        s.lastRemindedAt ? ` Reminded ${shortDate(s.lastRemindedAt.slice(0, 10))}.` : ""
                      }`
                  : s.status === "confirmed"
                    ? "Confirmed."
                    : s.status === "rejected"
                      ? `Not received${s.rejectReason ? `: ${s.rejectReason}` : "."}`
                      : "Withdrawn."}
              </p>
              {toMe && (
                <div className="flex gap-2 max-md:[&>*]:flex-1">
                  <button
                    type="button"
                    className={button.primary}
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        s.id,
                        (c) => c.rpc("confirm_repayment", { p_actor: me!, p_repayment: s.id }),
                        (d) => statusText(d, "confirmed", `Confirmed. ${money(s)} now counts in your balance with ${name(s.payerId)}.`),
                      )
                    }
                  >
                    <Icon name="check" />
                    Confirm received
                  </button>
                  <button type="button" className={button.secondary} disabled={busy !== null} onClick={() => setRejecting(s)}>
                    Not received
                  </button>
                </div>
              )}
              {fromMe && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={button.ghost}
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        s.id,
                        (c) => c.rpc("remind_repayment", { p_actor: me!, p_repayment: s.id }),
                        (d) => statusText(d, "reminded", `Reminder sent to ${name(s.recipientId)}.`),
                      )
                    }
                  >
                    <Icon name="clock" />
                    Remind
                  </button>
                  <button
                    type="button"
                    className={button.ghost}
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        s.id,
                        (c) => c.rpc("cancel_repayment", { p_actor: me!, p_repayment: s.id }),
                        (d) => statusText(d, "cancelled", "Repayment withdrawn."),
                      )
                    }
                  >
                    Withdraw
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {me && (
        <TextPanel
          open={rejecting !== null}
          title="Not received"
          intro={
            rejecting && (
              <p>
                {name(rejecting.payerId)} says they repaid you {money(rejecting)}. If it hasn&apos;t arrived, it won&apos;t count, and
                they&apos;ll see your note.
              </p>
            )
          }
          label="Note (optional)"
          placeholder="Nothing in my account yet"
          hint={`${rejecting ? name(rejecting.payerId) : "They"} will see this.`}
          action="Mark not received"
          optional
          onClose={() => setRejecting(null)}
          onSubmit={async (reason) => {
            const s = rejecting!;
            const ok = await run(
              s.id,
              (c) => c.rpc("reject_repayment", { p_actor: me, p_repayment: s.id, p_reason: reason || null }),
              (d) => statusText(d, "rejected", `Marked not received. ${name(s.payerId)} has been told.`),
            );
            if (ok) setRejecting(null);
            return undefined;
          }}
        />
      )}
    </section>
  );
}

/** An expense's Disputes and what the acting Member can do about them. */
export function ExpenseDisputes({
  expense,
  disputes,
  me,
  name,
  canOpen = true,
  onChanged,
}: {
  expense: ExpenseView;
  disputes: DisputeView[];
  me: string | null;
  name: (id: string) => string;
  /** False for a Former Member: they settle existing Disputes but open none. */
  canOpen?: boolean;
  onChanged: () => void;
}) {
  const { busy, run } = useMoneyAction(onChanged);
  const [panel, setPanel] = useState<{ kind: "open" } | { kind: "respond"; dispute: DisputeView } | null>(null);
  const reversed = expense.reversedAt !== null;
  const open = disputes.filter((d) => d.status === "open");
  const canDispute =
    canOpen &&
    me !== null &&
    !reversed &&
    expense.payerId !== me &&
    expense.shares.some((s) => s.memberId === me && s.amount > 0) &&
    !open.some((d) => d.memberId === me);

  return (
    <>
      {open.map((d) => (
        <div key={d.id} className="flex flex-col gap-2 rounded-md bg-subtle p-3 text-sm">
          <p>
            <Icon name="alert" className="mr-1 inline align-[-2px]" />
            <strong>{d.memberId === me ? "You" : name(d.memberId)}</strong> disputed this: {d.reason}
          </p>
          {d.response && (
            <p>
              <strong>{expense.payerId === me ? "You" : name(expense.payerId)}</strong> answered: {d.response}
            </p>
          )}
          {expense.version > d.expenseVersion && <p className="text-muted">Corrected since it was disputed.</p>}
          <p className="text-muted">Kept out of balances until {d.memberId === me ? "you say" : `${name(d.memberId)} says`} it&apos;s resolved.</p>
          <div className="flex flex-wrap gap-2">
            {expense.payerId === me && (
              <button type="button" className={button.ghost} disabled={busy !== null} onClick={() => setPanel({ kind: "respond", dispute: d })}>
                Respond
              </button>
            )}
            {d.memberId === me && (
              <>
                <button
                  type="button"
                  className={button.ghost}
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      d.id,
                      (c) => c.rpc("resolve_dispute", { p_actor: me, p_dispute: d.id }),
                      (r) => statusText(r, "resolved", "Dispute resolved. The expense counts in balances again."),
                    )
                  }
                >
                  <Icon name="check" />
                  It&apos;s resolved
                </button>
                <button
                  type="button"
                  className={button.ghost}
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      d.id,
                      (c) => c.rpc("withdraw_dispute", { p_actor: me, p_dispute: d.id }),
                      (r) => statusText(r, "withdrawn", "Dispute withdrawn. The expense counts in balances again."),
                    )
                  }
                >
                  Withdraw
                </button>
              </>
            )}
          </div>
        </div>
      ))}
      {canDispute && (
        <div>
          <button type="button" className={button.ghost} onClick={() => setPanel({ kind: "open" })}>
            <Icon name="alert" />
            Dispute
          </button>
        </div>
      )}
      {me && (
        <TextPanel
          open={panel !== null}
          title={panel?.kind === "respond" ? `Respond to ${name(panel.dispute.memberId)}` : `Dispute ${expense.description}`}
          intro={
            panel?.kind === "respond" ? (
              <p>
                {name(panel.dispute.memberId)} says: {panel.dispute.reason}. Answer here, or correct the expense. It stays out of
                balances until they say it&apos;s resolved.
              </p>
            ) : (
              <p>
                The whole expense stays visible but out of everyone&apos;s balances and repayments until you say it&apos;s
                resolved or withdraw it. {name(expense.payerId)} can answer or correct it.
              </p>
            )
          }
          label={panel?.kind === "respond" ? "Response" : "Why"}
          placeholder={panel?.kind === "respond" ? "The receipt is in the kitchen drawer" : "I was away that week"}
          hint="Everyone sees this in the Activity log."
          action={panel?.kind === "respond" ? "Send response" : "Open Dispute"}
          onClose={() => setPanel(null)}
          onSubmit={async (text) => {
            if (!panel) return undefined;
            const ok =
              panel.kind === "respond"
                ? await run(
                    panel.dispute.id,
                    (c) => c.rpc("respond_dispute", { p_actor: me, p_dispute: panel.dispute.id, p_response: text }),
                    () => "Response sent.",
                  )
                : await run(
                    expense.id,
                    (c) => c.rpc("open_dispute", { p_actor: me, p_expense: expense.id, p_reason: text }),
                    () => `Disputed. ${name(expense.payerId)} has been told.`,
                  );
            if (ok) setPanel(null);
            return undefined;
          }}
        />
      )}
    </>
  );
}
