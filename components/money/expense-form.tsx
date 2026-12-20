"use client";

import { useId, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { localToday } from "@/lib/household/today";
import {
  amountInput,
  CATEGORIES,
  expenseActionError,
  formatMoney,
  parseAmount,
  sharePreview,
  type Split,
} from "@/lib/money";
import type { ExpenseView } from "@/lib/money/load";
import { hasErrorCode } from "@/lib/errors/codes";
import { Field, FormAlert } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { button } from "@/components/ui/styles";

export interface FormMember {
  id: string;
  displayName: string;
}

export type SaveOutcome = { kind: "recorded" | "edited" | "unchanged" } | { kind: "awaiting_consent"; names: string[] };

const selectClass =
  "block min-h-12 w-full rounded-sm border border-line-strong bg-surface px-3 py-[11px] text-md";

/**
 * Record or correct a Shared expense (the acting Member is the Payer): amount,
 * description, category, date, participants and an equal or exact split with
 * a live preview of every Share. Correcting needs a reason and is refused if
 * the expense changed since it was opened.
 */
export function ExpenseForm({
  open,
  actorId,
  currency,
  members,
  editing,
  onClose,
  onSaved,
}: {
  open: boolean;
  actorId: string;
  currency: string;
  /** Members who can take a Share (current Members), in joining order. */
  members: readonly FormMember[];
  /** The expense being corrected, or null to record a new one. */
  editing: ExpenseView | null;
  onClose: () => void;
  onSaved: (outcome: SaveOutcome) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Panel
      open={open}
      title={editing ? `Correct ${editing.description}` : "Add expense"}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={button.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="expense-form" className={button.primary} disabled={busy}>
            {busy ? "Saving…" : editing ? "Save correction" : "Add expense"}
          </button>
        </>
      }
    >
      {open && (
        <ExpenseFields
          key={editing ? `${editing.id}:${editing.version}` : "new"}
          actorId={actorId}
          currency={currency}
          members={members}
          editing={editing}
          onBusy={setBusy}
          onSaved={onSaved}
        />
      )}
    </Panel>
  );
}

function ExpenseFields({
  actorId,
  currency,
  members,
  editing,
  onBusy,
  onSaved,
}: {
  actorId: string;
  currency: string;
  members: readonly FormMember[];
  editing: ExpenseView | null;
  onBusy: (busy: boolean) => void;
  onSaved: (outcome: SaveOutcome) => void;
}) {
  const today = localToday();
  const code = editing?.currency ?? currency;
  const [totalText, setTotalText] = useState(editing ? amountInput(editing.total, code) : "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const [category, setCategory] = useState(editing?.category ?? "groceries");
  const [spentOn, setSpentOn] = useState(editing?.spentOn ?? today);
  const [split, setSplit] = useState<Split>(editing?.split ?? "equal");
  const [participants, setParticipants] = useState<string[]>(
    editing ? editing.shares.map((s) => s.memberId) : members.map((m) => m.id),
  );
  const [amountTexts, setAmountTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries((editing?.shares ?? []).map((s) => [s.memberId, amountInput(s.amount, code)])),
  );
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const ids = { split: useId(), people: useId(), preview: useId() };

  // A Former Member who still has a Share on an expense being corrected stays listed.
  const listed = [
    ...members,
    ...(editing?.shares ?? [])
      .filter((s) => !members.some((m) => m.id === s.memberId))
      .map((s) => ({ id: s.memberId, displayName: "A former Member" })),
  ];
  const name = (id: string) => listed.find((m) => m.id === id)?.displayName ?? "A former Member";

  const total = parseAmount(totalText, code);
  const amounts = Object.fromEntries(
    participants.map((id) => [id, parseAmount(amountTexts[id] ?? "", code, { allowZero: true }) ?? 0]),
  );
  const preview = total === null ? null : sharePreview({ split, total, participants, amounts }, listed);

  function chooseSplit(next: Split) {
    // Switching to exact starts from the equal Shares, so only the differences need typing.
    if (next === "exact" && preview?.ok && participants.every((id) => !amountTexts[id])) {
      setAmountTexts(Object.fromEntries(preview.shares.map((s) => [s.memberId, amountInput(s.amount, code)])));
    }
    setSplit(next);
  }

  function toggle(id: string, on: boolean) {
    setParticipants((p) => (on ? [...p, id] : p.filter((x) => x !== id)));
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (total === null) found.total = "Enter an amount above zero, like 250 or 99.50.";
    if (!description.trim()) found.description = "Say what it was for.";
    if (participants.length === 0) found.people = "Pick at least one person to share it.";
    if (split === "exact") {
      for (const id of participants) {
        if (parseAmount(amountTexts[id] ?? "", code, { allowZero: true }) === null) {
          found[`share-${id}`] = "Enter an amount, or 0.";
        }
      }
      if (preview && !preview.ok && preview.reason !== "no_participants") {
        found.people = `The Shares are ${formatMoney(preview.difference, code)} ${preview.reason === "short" ? "short of" : "over"} the total.`;
      }
    }
    if (editing && !reason.trim()) found.reason = "Say why you're correcting it.";
    setErrors(found);
    setFormError(undefined);
    if (Object.keys(found).length > 0 || total === null || !preview?.ok) return;

    const ordered = preview.shares.map((s) => s.memberId);
    const args = {
      p_actor: actorId,
      p_total: total,
      p_category: category,
      p_description: description,
      p_spent_on: spentOn,
      p_today: today,
      p_split: split,
      p_participants: ordered,
      // An equal split ignores these: the database divides the total itself.
      p_amounts: preview.shares.map((s) => s.amount),
    };
    onBusy(true);
    const supabase = createClient();
    const { data, error } = editing
      ? await supabase.rpc("edit_expense", {
          ...args,
          p_expense: editing.id,
          p_version: editing.version,
          p_reason: reason,
        })
      : // The currency the form showed: the database refuses it if the Household's changed since.
        await supabase.rpc("record_expense", { ...args, p_currency: code });
    onBusy(false);
    if (error || !data) {
      const message = expenseActionError(error);
      if (hasErrorCode(error, "invalid_amount")) setErrors({ total: message });
      else if (hasErrorCode(error, "invalid_description")) setErrors({ description: message });
      else if (hasErrorCode(error, "invalid_date")) setErrors({ spentOn: message });
      else if (hasErrorCode(error, "reason_required")) setErrors({ reason: message });
      else setFormError(message);
      return;
    }
    const result = data as { status: "recorded" | "edited" | "unchanged" | "awaiting_consent" };
    if (result.status === "awaiting_consent") {
      // The later joiners: the database decides, the screen names whoever is new or charged more.
      const before = new Map(editing?.shares.map((s) => [s.memberId, s.amount]) ?? []);
      const names = preview.shares
        .filter((s) => !editing || s.amount > (before.get(s.memberId) ?? -1))
        .map((s) => name(s.memberId));
      onSaved({ kind: "awaiting_consent", names });
    } else {
      onSaved({ kind: result.status });
    }
  }

  return (
    <form id="expense-form" noValidate onSubmit={submit} className="flex flex-col gap-5">
      {formError && <FormAlert>{formError}</FormAlert>}
      <p className="text-sm text-muted">
        You paid. Everyone you pick owes you their Share; your own Share is just what you spent.
      </p>
      <Field
        id="expense-total"
        label={`Amount (${code})`}
        inputMode="decimal"
        autoComplete="off"
        data-autofocus=""
        value={totalText}
        onChange={(e) => setTotalText(e.target.value)}
        error={errors.total}
      />
      <Field
        id="expense-description"
        label="What for"
        maxLength={80}
        autoComplete="off"
        placeholder="Weekly groceries"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        error={errors.description}
      />
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <label htmlFor="expense-category" className="mb-2 block text-sm font-semibold">
            Category
          </label>
          <select id="expense-category" className={selectClass} value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <Field
          id="expense-date"
          label="Date paid"
          type="date"
          max={today}
          value={spentOn}
          onChange={(e) => setSpentOn(e.target.value)}
          error={errors.spentOn}
        />
      </div>

      <fieldset aria-describedby={ids.split}>
        <legend className="mb-2 text-sm font-semibold">Split</legend>
        <div className="flex gap-2">
          {(["equal", "exact"] as const).map((s) => (
            <label
              key={s}
              className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-sm px-3 text-sm font-semibold inset-shadow-ring has-checked:bg-primary-tint has-checked:text-primary"
            >
              <input type="radio" name="split" value={s} checked={split === s} onChange={() => chooseSplit(s)} className="sr-only" />
              {s === "equal" ? "Equally" : "Exact amounts"}
            </label>
          ))}
        </div>
        <p id={ids.split} className="mt-2 text-sm text-muted">
          {split === "equal"
            ? "Any amount that can't divide evenly goes one paisa or cent at a time to the first people listed."
            : "Enter each person's Share. They must add up to the total."}
        </p>
      </fieldset>

      <fieldset aria-describedby={errors.people ? `${ids.people}-error` : undefined}>
        <legend className="mb-2 text-sm font-semibold">Shared with</legend>
        <ul className="divide-y divide-line rounded-lg bg-surface inset-shadow-ring">
          {listed.map((m) => {
            const on = participants.includes(m.id);
            const share = preview?.ok ? preview.shares.find((s) => s.memberId === m.id) : undefined;
            const former = !members.some((x) => x.id === m.id);
            return (
              <li key={m.id} className="flex min-h-13 items-center gap-3 py-1.5 pr-2 pl-4">
                <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    className="size-5 accent-primary"
                    checked={on}
                    disabled={former && !on}
                    onChange={(e) => toggle(m.id, e.target.checked)}
                  />
                  <span className="font-semibold">{m.displayName}</span>
                  {former && <span className="text-sm text-muted">Left: their Share can stay or go down</span>}
                </label>
                {on && split === "exact" ? (
                  <div className="w-32">
                    <label htmlFor={`share-${m.id}`} className="sr-only">
                      {m.displayName}&apos;s Share
                    </label>
                    <input
                      id={`share-${m.id}`}
                      inputMode="decimal"
                      autoComplete="off"
                      aria-invalid={errors[`share-${m.id}`] ? true : undefined}
                      value={amountTexts[m.id] ?? ""}
                      onChange={(e) => setAmountTexts((a) => ({ ...a, [m.id]: e.target.value }))}
                      className="block min-h-11 w-full rounded-sm border border-line-strong bg-surface px-3 text-right tabular-nums aria-invalid:border-2 aria-invalid:border-danger"
                    />
                  </div>
                ) : (
                  on && <span className="text-sm font-semibold tabular-nums">{share ? formatMoney(share.amount, code) : "—"}</span>
                )}
              </li>
            );
          })}
        </ul>
        {errors.people && (
          <p id={`${ids.people}-error`} className="mt-2 text-sm font-semibold text-danger">
            {errors.people}
          </p>
        )}
        <p id={ids.preview} role="status" className="mt-2 text-sm text-muted">
          {preview === null
            ? null
            : preview.ok
              ? preview.remainder > 0
                ? `${formatMoney(total ?? 0, code)} doesn't divide evenly: ${preview.remainder === 1 ? "the extra" : `${preview.remainder} extra`} ${formatMoney(1, code)} ${preview.remainder === 1 ? "goes" : "go"} to ${preview.shares
                    .slice(0, preview.remainder)
                    .map((s) => name(s.memberId))
                    .join(", ")}.`
                : `Shares add up to ${formatMoney(total ?? 0, code)}.`
              : preview.reason === "no_participants"
                ? null
                : `Shares are ${formatMoney(preview.difference, code)} ${preview.reason === "short" ? "short of" : "over"} the total.`}
        </p>
      </fieldset>

      {editing && (
        <Field
          id="expense-reason"
          label="Why the correction"
          maxLength={200}
          autoComplete="off"
          placeholder="The receipt said 450"
          hint="Everyone sees this in the Activity log."
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          error={errors.reason}
        />
      )}
      <p className="text-sm text-muted">
        Someone who joined after the date paid is only charged once they agree to their Share.
      </p>
    </form>
  );
}
