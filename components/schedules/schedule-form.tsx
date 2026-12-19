"use client";

import { useId, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import type { HouseholdMember } from "@/lib/household/acting-member";
import { Avatar } from "@/components/ui/avatar";
import { Field, FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";
import { button } from "@/components/ui/styles";
import { shortDate } from "@/lib/board";
import { addDays, INPUT_LIMITS, isIsoDate, nextOccurrences, ROOMS, rotationTurns, type IsoDate, type Unavailability } from "@/lib/rules";
import { scheduleActionError, type ScheduleField } from "@/lib/schedules";

const EFFORTS = [
  { value: 1, label: "1 · Light" },
  { value: 2, label: "2 · Medium" },
  { value: 3, label: "3 · Heavy" },
] as const;

/** Turns previewed while setting a Schedule up. */
const PREVIEW_TURNS = 4;

type Errors = Partial<Record<ScheduleField, string>>;

/**
 * Set up a weekly Schedule: the Chore's fields, the first date (its weekday is
 * the Schedule's) and who takes turns. Everyone (the default) also includes
 * anyone who joins later; otherwise just the people chosen. Turns follow join
 * order, previewed here exactly as the database will take them.
 */
export function ScheduleForm({
  actorId,
  today,
  members,
  unavailability,
  onClose,
  onSaved,
}: {
  actorId: string;
  today: IsoDate;
  /** The Household's current Members, in join order. */
  members: readonly HouseholdMember[];
  unavailability: readonly Unavailability[];
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const formId = useId();
  const [name, setName] = useState("");
  const [startsOn, setStartsOn] = useState<IsoDate>(today);
  const [effort, setEffort] = useState<number | null>(null);
  const [room, setRoom] = useState("");
  const [notes, setNotes] = useState("");
  const [everyone, setEveryone] = useState(true);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(members.map((m) => m.id)));
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const rotation = everyone ? members : members.filter((m) => chosen.has(m.id));
  const turns = isIsoDate(startsOn)
    ? rotationTurns({
        slots: rotation.map((m, i) => ({ memberId: m.id, position: i + 1 })),
        nextPosition: 1,
        dates: nextOccurrences(startsOn, addDays(startsOn, -1), PREVIEW_TURNS),
        unavailable: unavailability,
      })
    : [];
  const nameOf = (id: string) => members.find((m) => m.id === id)?.displayName ?? "";

  function showErrors(next: Errors) {
    setErrors(next);
    const first = (["name", "startsOn", "effort", "rotation", "room", "notes"] as const).find((f) => next[f]);
    if (first) document.getElementById(`${formId}-${first}`)?.focus();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const next: Errors = {};
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > INPUT_LIMITS.choreNameMax) {
      next.name = `Give this chore a name of up to ${INPUT_LIMITS.choreNameMax} characters.`;
    }
    if (!isIsoDate(startsOn) || startsOn < today || startsOn > addDays(today, 365)) {
      next.startsOn = "Choose a start date from today to a year ahead.";
    }
    if (effort === null) next.effort = "Choose an effort.";
    if (rotation.length === 0) next.rotation = "Choose at least one person to take turns.";
    if (notes.trim().length > INPUT_LIMITS.choreNotesMax) {
      next.notes = `Keep notes to ${INPUT_LIMITS.choreNotesMax} characters or fewer.`;
    }
    if (Object.keys(next).length > 0) {
      showErrors(next);
      return;
    }
    setErrors({});
    setFailure(null);
    setBusy(true);
    const { error } = await createClient().rpc("create_schedule", {
      p_actor: actorId,
      p_today: today,
      p_name: trimmed,
      p_starts_on: startsOn,
      p_effort: effort!,
      p_room: room || null,
      p_notes: notes.trim() || null,
      p_members: everyone ? null : rotation.map((m) => m.id),
    });
    setBusy(false);
    if (error) {
      const problem = scheduleActionError(error);
      if (problem.field) showErrors({ [problem.field]: problem.message });
      else setFailure(problem.message);
      return;
    }
    onSaved(trimmed);
  }

  const fieldError = (field: ScheduleField) =>
    errors[field] && (
      <p id={`${formId}-${field}-error`} className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-danger">
        <Icon name="alert" small />
        {errors[field]}
      </p>
    );
  const chip = (pressed: boolean) =>
    `flex min-h-11 items-center justify-center rounded-sm px-1 py-1.5 text-sm font-semibold transition-[background,box-shadow] duration-(--duration-select) ${
      pressed ? "bg-primary text-white" : "bg-surface inset-shadow-ring hover:bg-subtle"
    }`;

  return (
    <Panel
      open
      title="New weekly schedule"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={button.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form={formId} className={button.primary} disabled={busy} aria-busy={busy}>
            {busy ? "Saving…" : "Save schedule"}
          </button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
        {failure && <FormAlert>{failure}</FormAlert>}
        <Field
          id={`${formId}-name`}
          label="Chore"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={INPUT_LIMITS.choreNameMax}
          error={errors.name}
          data-autofocus
          autoComplete="off"
        />
        <Field
          id={`${formId}-startsOn`}
          label="First date"
          type="date"
          min={today}
          max={addDays(today, 365)}
          value={startsOn}
          onChange={(e) => setStartsOn(e.target.value)}
          error={errors.startsOn}
          hint="It repeats every week on the same day."
        />

        <div role="group" aria-labelledby={`${formId}-effort-label`}>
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

        <fieldset id={`${formId}-rotation`} tabIndex={-1}>
          <legend className="mb-2 text-sm font-semibold">Who takes turns</legend>
          <div className="flex flex-col gap-2">
            <label className="flex min-h-11 items-center gap-3">
              <input type="radio" name={`${formId}-who`} checked={everyone} onChange={() => setEveryone(true)} className="size-5" />
              <span>Everyone, and anyone who joins later</span>
            </label>
            <label className="flex min-h-11 items-center gap-3">
              <input type="radio" name={`${formId}-who`} checked={!everyone} onChange={() => setEveryone(false)} className="size-5" />
              <span>Only the people I choose</span>
            </label>
          </div>
          {!everyone && (
            <ul className="mt-2 flex flex-col gap-1 pl-8">
              {members.map((m) => (
                <li key={m.id}>
                  <label className="flex min-h-11 items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-5"
                      checked={chosen.has(m.id)}
                      onChange={(e) => {
                        const next = new Set(chosen);
                        if (e.target.checked) next.add(m.id);
                        else next.delete(m.id);
                        setChosen(next);
                      }}
                    />
                    <Avatar name={m.displayName} colour={m.colour} size={24} />
                    {m.displayName}
                    {m.id === actorId ? " (you)" : ""}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {fieldError("rotation")}
        </fieldset>

        {turns.length > 0 && rotation.length > 0 && (
          <div className="rounded-md bg-canvas px-4 py-3">
            <p className="mb-1 text-sm font-semibold">First turns, in join order</p>
            <ul className="text-sm">
              {turns.map((turn) => (
                <li key={turn.date}>
                  {shortDate(turn.date)}: {turn.memberId ? nameOf(turn.memberId) : "Unassigned (everyone away)"}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-sm text-muted">People away on a date are skipped; turns carry on after whoever does it.</p>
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
            className="block min-h-12 w-full rounded-sm border border-line-strong bg-surface px-3 text-md"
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
            <span className="text-sm text-muted tabular-nums">
              {notes.length}/{INPUT_LIMITS.choreNotesMax}
            </span>
          </div>
          <textarea
            id={`${formId}-notes`}
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            aria-invalid={errors.notes ? true : undefined}
            className="block w-full rounded-sm border border-line-strong bg-surface px-3.5 py-2.5 text-md aria-invalid:border-2 aria-invalid:border-danger"
          />
          {fieldError("notes")}
        </div>
      </form>
    </Panel>
  );
}
