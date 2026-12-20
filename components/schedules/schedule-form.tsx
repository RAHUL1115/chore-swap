"use client";

import Link from "next/link";
import { useEffect, useId, useState, type FormEvent } from "react";
import { createScheduleAction } from "@/app/h/[householdId]/schedules/actions";
import { createClient } from "@/lib/supabase/client";
import type { HouseholdMember } from "@/lib/household/acting-member";
import { Avatar } from "@/components/ui/avatar";
import { Field, FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";
import { button, iconButton } from "@/components/ui/styles";
import { shortDate } from "@/lib/board";
import { addDays, INPUT_LIMITS, isIsoDate, isoWeekday, ROOMS, type IsoDate } from "@/lib/rules";
import {
  currentGroup,
  describeRecurrence,
  MAX_INTERVAL_WEEKS,
  previewSchedule,
  scheduleActionError,
  WEEKDAY_NAMES,
  WEEKDAY_SHORT,
  type ScheduleField,
  type Turn,
} from "@/lib/schedules";

const EFFORTS = [
  { value: 1, label: "1 · Light" },
  { value: 2, label: "2 · Medium" },
  { value: 3, label: "3 · Heavy" },
] as const;

/** Upcoming occurrences previewed while setting a Schedule up. */
const PREVIEW_TURNS = 6;
/** Wait this long after the last change before asking for a fresh preview. */
const PREVIEW_DELAY_MS = 300;

type Errors = Partial<Record<ScheduleField, string>>;

type Preview = { key: string; turns: Turn[] } | { key: string; error: string };

/**
 * Set up a Schedule: the Chore's fields, the first date and who takes turns.
 * Free: every week on the first date's weekday, everyone taking turns in join
 * order (anyone who joins later too). Household Pro (story 13, 14) adds
 * chosen weekdays, a repeat every few weeks and a Rotation group: chosen
 * people in a chosen order, which nobody joins later. The upcoming turns are
 * previewed by the database, exactly as it will generate them.
 */
export function ScheduleForm({
  householdId,
  actorId,
  today,
  pro,
  members,
  refreshKey = 0,
  onClose,
  onSaved,
}: {
  householdId: string;
  actorId: string;
  today: IsoDate;
  /** The Household has Household Pro (always in a Demo). */
  pro: boolean;
  /** The Household's current Members, in join order. */
  members: readonly HouseholdMember[];
  /** Changes whenever the Household's data does (e.g. someone's unavailability): the preview reloads. */
  refreshKey?: number | string;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const formId = useId();
  const [name, setName] = useState("");
  const [startsOn, setStartsOn] = useState<IsoDate>(today);
  const [effort, setEffort] = useState<number | null>(null);
  const [room, setRoom] = useState("");
  const [notes, setNotes] = useState("");
  // Null: follow the first date's weekday (all a free Household can have).
  const [chosenDays, setChosenDays] = useState<number[] | null>(null);
  const [intervalWeeks, setIntervalWeeks] = useState(1);
  const [everyone, setEveryone] = useState(true);
  // A Rotation group, in turn order.
  const [group, setGroup] = useState<string[]>(() => members.map((m) => m.id));
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);

  const validStart = isIsoDate(startsOn) && startsOn >= today && startsOn <= addDays(today, 365);
  const weekdays = chosenDays ?? (isIsoDate(startsOn) ? [isoWeekday(startsOn)] : []);
  // Someone who left while this was open drops out of the group (the database would refuse them).
  const liveGroup = currentGroup(group, members);
  const rotation = everyone ? null : liveGroup;
  const nameOf = (id: string) => members.find((m) => m.id === id)?.displayName ?? "";

  const draftKey = JSON.stringify([startsOn, weekdays, intervalWeeks, rotation, members.map((m) => m.id), refreshKey]);
  const canPreview = validStart && weekdays.length > 0 && (rotation === null || rotation.length > 0);
  useEffect(() => {
    if (!canPreview) return;
    let current = true;
    const key = draftKey;
    const timer = setTimeout(async () => {
      const result = await previewSchedule(createClient(), householdId, today, {
        startsOn,
        weekdays,
        intervalWeeks,
        members: rotation,
      }, PREVIEW_TURNS);
      if (!current) return;
      setPreview("turns" in result ? { key, turns: result.turns } : { key, error: scheduleActionError(result.error).message });
    }, PREVIEW_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // draftKey stands for startsOn, weekdays, intervalWeeks, rotation, the Members and refreshKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, canPreview, householdId, today]);
  const shownPreview = canPreview && preview?.key === draftKey ? preview : null;

  function showErrors(next: Errors) {
    setErrors(next);
    const first = (["name", "startsOn", "weekdays", "interval", "effort", "rotation", "room", "notes"] as const).find(
      (f) => next[f],
    );
    if (first) document.getElementById(`${formId}-${first}`)?.focus();
  }

  function toggleDay(day: number) {
    const next = weekdays.includes(day) ? weekdays.filter((d) => d !== day) : [...weekdays, day].sort((a, b) => a - b);
    setChosenDays(next);
  }

  function toggleMember(id: string, on: boolean) {
    setGroup(on ? [...liveGroup, id] : liveGroup.filter((m) => m !== id));
  }

  function move(index: number, by: -1 | 1) {
    const next = [...liveGroup];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setGroup(next);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const next: Errors = {};
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > INPUT_LIMITS.choreNameMax) {
      next.name = `Give this chore a name of up to ${INPUT_LIMITS.choreNameMax} characters.`;
    }
    if (!validStart) next.startsOn = "Choose a start date from today to a year ahead.";
    if (weekdays.length === 0) next.weekdays = "Choose at least one day of the week.";
    if (effort === null) next.effort = "Choose an effort.";
    if (rotation !== null && rotation.length === 0) next.rotation = "Choose at least one person to take turns.";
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
    let result;
    try {
      result = await createScheduleAction({
        actorId,
        today,
        name: trimmed,
        startsOn,
        effort: effort!,
        room: room || null,
        notes: notes.trim() || null,
        weekdays,
        intervalWeeks,
        members: rotation,
      });
    } catch {
      result = { ok: false as const, code: "failed" };
    }
    setBusy(false);
    if (!result.ok) {
      const problem = scheduleActionError({ message: result.code });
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
      title="New schedule"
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
          hint={
            pro
              ? "The schedule starts on the first chosen day from this date."
              : "It repeats every week on the same day."
          }
        />

        {pro && (
          <>
            <div role="group" aria-labelledby={`${formId}-weekdays-label`}>
              <p id={`${formId}-weekdays-label`} className="mb-2 text-sm font-semibold">
                Days
              </p>
              <div className="grid grid-cols-7 gap-1.5">
                {WEEKDAY_SHORT.map((label, i) => (
                  <button
                    key={label}
                    id={i === 0 ? `${formId}-weekdays` : undefined}
                    type="button"
                    className={chip(weekdays.includes(i + 1))}
                    aria-pressed={weekdays.includes(i + 1)}
                    aria-label={WEEKDAY_NAMES[i]}
                    onClick={() => toggleDay(i + 1)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {fieldError("weekdays")}
            </div>

            <div>
              <label htmlFor={`${formId}-interval`} className="mb-2 block text-sm font-semibold">
                Repeat
              </label>
              <select
                id={`${formId}-interval`}
                value={intervalWeeks}
                onChange={(e) => setIntervalWeeks(Number(e.target.value))}
                className="block min-h-12 w-full rounded-sm border border-line-strong bg-surface px-3 text-md"
              >
                {Array.from({ length: MAX_INTERVAL_WEEKS }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "Every week" : `Every ${n} weeks`}
                  </option>
                ))}
              </select>
              {fieldError("interval")}
              {weekdays.length > 0 && (
                <p className="mt-2 text-sm text-muted">{describeRecurrence(weekdays, intervalWeeks)}.</p>
              )}
            </div>
          </>
        )}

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
          {pro ? (
            <div className="flex flex-col gap-2">
              <label className="flex min-h-11 items-center gap-3">
                <input type="radio" name={`${formId}-who`} checked={everyone} onChange={() => setEveryone(true)} className="size-5" />
                <span>Everyone in join order, and anyone who joins later</span>
              </label>
              <label className="flex min-h-11 items-center gap-3">
                <input type="radio" name={`${formId}-who`} checked={!everyone} onChange={() => setEveryone(false)} className="size-5" />
                <span>A Rotation group: people I choose, in the order I set</span>
              </label>
            </div>
          ) : (
            <p className="text-sm">
              Everyone in join order, and anyone who joins later.{" "}
              <span className="text-muted">
                Household Pro adds chosen days, every few weeks and Rotation groups.{" "}
                <Link href={`/h/${householdId}/pro`} className="font-semibold text-info underline underline-offset-2">
                  Compare Free and Pro
                </Link>
              </span>
            </p>
          )}
          {pro && !everyone && (
            <div className="mt-2 flex flex-col gap-3 pl-8">
              <ul className="flex flex-col gap-1" aria-label="Members">
                {members.map((m) => (
                  <li key={m.id}>
                    <label className="flex min-h-11 items-center gap-3">
                      <input
                        type="checkbox"
                        className="size-5"
                        checked={liveGroup.includes(m.id)}
                        onChange={(e) => toggleMember(m.id, e.target.checked)}
                      />
                      <Avatar name={m.displayName} colour={m.colour} size={24} />
                      {m.displayName}
                      {m.id === actorId ? " (you)" : ""}
                    </label>
                  </li>
                ))}
              </ul>
              {liveGroup.length > 1 && (
                <div>
                  <p className="mb-1 text-sm font-semibold">Turn order</p>
                  <ol className="flex flex-col gap-1">
                    {liveGroup.map((id, i) => (
                      <li key={id} className="flex items-center gap-2 text-sm">
                        <span className="w-5 text-right text-muted tabular-nums">{i + 1}.</span>
                        <span className="flex-1">{nameOf(id)}</span>
                        <button
                          type="button"
                          className={iconButton}
                          disabled={i === 0}
                          aria-label={`Move ${nameOf(id)} earlier`}
                          onClick={() => move(i, -1)}
                        >
                          <Icon name="down" className="rotate-180" />
                        </button>
                        <button
                          type="button"
                          className={iconButton}
                          disabled={i === liveGroup.length - 1}
                          aria-label={`Move ${nameOf(id)} later`}
                          onClick={() => move(i, 1)}
                        >
                          <Icon name="down" />
                        </button>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              <p className="text-sm text-muted">People who join later aren&apos;t added to a Rotation group.</p>
            </div>
          )}
          {fieldError("rotation")}
        </fieldset>

        {shownPreview && (
          <div className="rounded-md bg-canvas px-4 py-3" aria-live="polite">
            <p className="mb-1 text-sm font-semibold">Upcoming</p>
            {"error" in shownPreview ? (
              <p className="text-sm text-danger">{shownPreview.error}</p>
            ) : (
              <ul className="text-sm">
                {shownPreview.turns.map((turn) => (
                  <li key={turn.date}>
                    {shortDate(turn.date)}: {turn.memberId ? nameOf(turn.memberId) : "Unassigned (nobody available)"}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-sm text-muted">
              People away on a date are skipped; turns carry on after whoever does it.
            </p>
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
