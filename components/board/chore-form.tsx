"use client";

import { useId, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/ui/avatar";
import { Field, FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";
import { button } from "@/components/ui/styles";
import {
  assigneeHint,
  boardWeeks,
  choreSaveError,
  listNames,
  shortDate,
  type BoardChore,
  type BoardMember,
  type ChoreField,
} from "@/lib/board";
import {
  addDays,
  changesThatCancelRequest,
  choreInputSchema,
  INPUT_LIMITS,
  ROOMS,
  sameWeek,
  type IsoDate,
} from "@/lib/rules";
import { MemberPicker, UNASSIGNED } from "./member-picker";

const EFFORTS = [
  { value: 1, label: "1 · Light" },
  { value: 2, label: "2 · Medium" },
  { value: 3, label: "3 · Heavy" },
] as const;

type Errors = Partial<Record<ChoreField, string>>;

export interface SavedChore {
  name: string;
  dueDate: IsoDate;
  assigneeName: string | null;
}

/**
 * Add or edit a Chore in the side panel / bottom sheet. What was typed is
 * kept on every failure; the board changes only after the save succeeds.
 */
export function ChoreForm({
  mode,
  chore,
  inPendingRequest,
  defaultDueDate,
  today,
  chores,
  members,
  actingMemberId,
  onClose,
  onSaved,
  onFailed,
  requestSwapEntry,
}: {
  mode: "add" | "edit";
  /** The Chore being edited. */
  chore?: BoardChore;
  /** The edited Chore is in a pending Swap request. */
  inPendingRequest?: boolean;
  defaultDueDate: IsoDate;
  today: IsoDate;
  chores: readonly BoardChore[];
  members: readonly BoardMember[];
  actingMemberId: string;
  onClose: () => void;
  onSaved: (saved: SavedChore) => Promise<void>;
  /** A save failed: the board is re-fetched so it reflects what's really stored. */
  onFailed: () => void;
  /** Where T8 puts "Request a swap" for the edited Chore; omitted until then. */
  requestSwapEntry?: React.ReactNode;
}) {
  const formId = useId();
  const [name, setName] = useState(chore?.name ?? "");
  const [dueDate, setDueDate] = useState<IsoDate>(chore?.dueDate ?? defaultDueDate);
  const [effort, setEffort] = useState<number | null>(chore?.effort ?? null);
  const [room, setRoom] = useState(chore?.room ?? "");
  const [notes, setNotes] = useState(chore?.notes ?? "");
  const [pickedAssignee, setPickedAssignee] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { thisWeek, nextWeek } = boardWeeks(today);
  const hint = assigneeHint({ chores, members, today, dueDate, effort, excludeChoreId: chore?.id });
  const cancelling =
    mode === "edit" && chore && inPendingRequest && effort !== null
      ? changesThatCancelRequest(
          { name: chore.name, dueDate: chore.dueDate, effort: chore.effort },
          { name: name.trim(), dueDate, effort: effort as 1 | 2 | 3 },
        )
      : [];
  const assignee = chore ? members.find((m) => m.id === chore.assigneeId) : undefined;

  function showErrors(next: Errors) {
    setErrors(next);
    const first = (["name", "dueDate", "effort", "assignee", "room", "notes"] as const).find((f) => next[f]);
    if (first) document.getElementById(`${formId}-${first}`)?.focus();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const parsed = choreInputSchema(today).safeParse({ name, dueDate, effort: effort ?? undefined, room, notes });
    const next: Errors = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as ChoreField;
        next[field] ??= field === "name" && !name.trim() ? "Give this chore a name." : issue.message;
      }
    }
    if (mode === "add" && pickedAssignee === null) next.assignee = "Choose who'll do it, or leave it unassigned.";
    if (!parsed.success || Object.keys(next).length) return showErrors(next);

    const input = parsed.data;
    setBusy(true);
    setFailure(null);
    setErrors({});
    const supabase = createClient();
    const { error } =
      mode === "add"
        ? await supabase.rpc("add_chore", {
            p_actor: actingMemberId,
            p_today: today,
            p_name: input.name,
            p_due_date: input.dueDate,
            p_effort: input.effort,
            p_room: input.room ?? undefined,
            p_notes: input.notes ?? undefined,
            p_assignee: pickedAssignee === UNASSIGNED ? undefined : (pickedAssignee ?? undefined),
          })
        : await supabase.rpc("edit_chore", {
            p_actor: actingMemberId,
            p_today: today,
            p_chore: chore!.id,
            p_name: input.name,
            p_due_date: input.dueDate,
            p_effort: input.effort,
            p_room: input.room ?? "",
            p_notes: input.notes ?? "",
          });
    if (error) {
      setBusy(false);
      const why = choreSaveError(error);
      if (why.field) showErrors({ [why.field]: why.message });
      else setFailure(why.message);
      onFailed();
      return;
    }
    const assigneeId = mode === "add" ? (pickedAssignee === UNASSIGNED ? null : pickedAssignee) : chore!.assigneeId;
    await onSaved({
      name: input.name,
      dueDate: input.dueDate,
      assigneeName: members.find((m) => m.id === assigneeId)?.displayName ?? null,
    });
    setBusy(false);
  }

  const fieldError = (field: ChoreField) =>
    errors[field] && (
      <p id={`${formId}-${field}-error`} className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-danger">
        <Icon name="alert" small />
        {errors[field]}
      </p>
    );
  const chip = (pressed: boolean) =>
    `flex min-h-11 flex-col items-center justify-center rounded-sm px-1 py-1.5 text-sm font-semibold transition-[background,box-shadow] duration-(--duration-select) ${
      pressed ? "bg-primary text-white" : "bg-surface inset-shadow-ring hover:bg-subtle"
    }`;

  return (
    <Panel
      open
      title={mode === "add" ? "Add chore" : "Edit chore"}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={button.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form={formId} className={button.primary} disabled={busy} aria-busy={busy}>
            {busy ? "Saving…" : failure ? "Try again" : mode === "add" ? "Add chore" : "Save changes"}
          </button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
        {failure && <FormAlert>Unable to save changes. {failure} Everything you typed is still here.</FormAlert>}

        <Field
          id={`${formId}-name`}
          label="Chore name"
          placeholder="What needs doing?"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={INPUT_LIMITS.choreNameMax + 20}
          error={errors.name}
          autoComplete="off"
          data-autofocus
        />

        <div
          role="group"
          aria-labelledby={`${formId}-due-label`}
          aria-describedby={errors.dueDate ? `${formId}-dueDate-error` : undefined}
        >
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <p id={`${formId}-due-label`} className="text-sm font-semibold">
              Due
            </p>
            <p className="text-sm text-muted">
              {sameWeek(dueDate, today) ? "This week" : sameWeek(dueDate, nextWeek) ? "Next week" : ""}
              {", "}
              {shortDate(dueDate)}
            </p>
          </div>
          {[
            { label: "This week", monday: thisWeek },
            { label: "Next week", monday: nextWeek },
          ].map((week, w) => (
            <div key={week.monday} className={w ? "mt-2" : ""}>
              <p className="sr-only">{week.label}</p>
              <div className="grid grid-cols-7 gap-1.5">
                {Array.from({ length: 7 }, (_, i) => {
                  const date = addDays(week.monday, i);
                  const [weekday, day] = shortDate(date).split(" ");
                  return (
                    <button
                      key={date}
                      id={date === dueDate ? `${formId}-dueDate` : undefined}
                      type="button"
                      className={chip(date === dueDate)}
                      aria-pressed={date === dueDate}
                      aria-label={`${shortDate(date)}${date === today ? ", today" : ""}`}
                      onClick={() => setDueDate(date)}
                    >
                      <span className="text-xs font-medium opacity-80">{weekday}</span>
                      <span>{day}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {fieldError("dueDate")}
        </div>

        <div
          role="group"
          aria-labelledby={`${formId}-effort-label`}
          aria-describedby={errors.effort ? `${formId}-effort-error` : undefined}
        >
          <p id={`${formId}-effort-label`} className="mb-2 text-sm font-semibold">
            Effort
          </p>
          <div className="grid grid-cols-3 gap-2">
            {EFFORTS.map((option, i) => (
              <button
                key={option.value}
                id={i === 0 ? `${formId}-effort` : undefined}
                type="button"
                className={chip(effort === option.value)}
                aria-pressed={effort === option.value}
                onClick={() => setEffort(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
          {fieldError("effort")}
        </div>

        {mode === "add" ? (
          <div id={`${formId}-assignee`} tabIndex={-1}>
            <MemberPicker
              id={`${formId}-assignee-picker`}
              hint={hint}
              value={pickedAssignee}
              onChange={setPickedAssignee}
              actingMemberId={actingMemberId}
              allowUnassigned
              error={errors.assignee}
            />
          </div>
        ) : (
          <div>
            <p className="mb-2 text-sm font-semibold">Who&apos;s doing it</p>
            <div className="flex items-center gap-3 rounded-md bg-canvas px-4 py-3">
              {assignee ? (
                <>
                  <Avatar name={assignee.displayName} colour={assignee.colour} />
                  <span className="flex-1 font-semibold">
                    {assignee.displayName}
                    {assignee.id === actingMemberId ? " (you)" : ""}
                  </span>
                  {requestSwapEntry}
                </>
              ) : (
                <span className="flex-1 text-muted">Unassigned. Use Assign on the board to give it to someone.</span>
              )}
            </div>
            {assignee && <p className="mt-2 text-sm text-muted">A chore only changes hands through an accepted swap.</p>}
          </div>
        )}

        <div>
          <label htmlFor={`${formId}-room`} className="mb-2 block text-sm font-semibold">
            Room <span className="font-medium text-muted">(optional)</span>
          </label>
          <select
            id={`${formId}-room`}
            value={room}
            onChange={(e) => setRoom(e.target.value)}
            aria-invalid={errors.room ? true : undefined}
            aria-describedby={errors.room ? `${formId}-room-error` : undefined}
            className="block min-h-12 w-full rounded-sm border border-line-strong bg-surface px-3 text-md aria-invalid:border-2 aria-invalid:border-danger"
          >
            <option value="">No room</option>
            {ROOMS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          {fieldError("room")}
        </div>

        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <label htmlFor={`${formId}-notes`} className="text-sm font-semibold">
              Notes <span className="font-medium text-muted">(optional)</span>
            </label>
            <span id={`${formId}-notes-count`} className="text-sm text-muted tabular-nums">
              {notes.length}/{INPUT_LIMITS.choreNotesMax}
            </span>
          </div>
          <textarea
            id={`${formId}-notes`}
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            aria-invalid={errors.notes ? true : undefined}
            aria-describedby={`${formId}-notes-count${errors.notes ? ` ${formId}-notes-error` : ""}`}
            className="block w-full rounded-sm border border-line-strong bg-surface px-3.5 py-2.5 text-md aria-invalid:border-2 aria-invalid:border-danger"
          />
          {fieldError("notes")}
        </div>

        {cancelling.length > 0 && (
          <p role="status" className="flex gap-2.5 rounded-md bg-warn-tint px-4 py-3 text-sm font-semibold text-warn">
            <Icon name="clock" className="mt-px" />
            <span>
              This chore is in a pending swap request. Saving will cancel the request, because its{" "}
              {listNames(cancelling.map((f) => (f === "dueDate" ? "due date" : f)))} changed.
            </span>
          </p>
        )}
      </form>
    </Panel>
  );
}
