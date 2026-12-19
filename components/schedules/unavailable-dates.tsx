"use client";

import { useId, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { Field, FormAlert } from "@/components/ui/field";
import { button } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import { shortDate } from "@/lib/board";
import { addDays, isIsoDate, type IsoDate } from "@/lib/rules";
import { scheduleActionError, type UnavailabilityView } from "@/lib/schedules";

function rangeLabel(r: { startsOn: IsoDate; endsOn: IsoDate }): string {
  return r.startsOn === r.endsOn ? shortDate(r.startsOn) : `${shortDate(r.startsOn)} to ${shortDate(r.endsOn)}`;
}

/**
 * Dates people are away (inclusive). Each Member adds and removes only their
 * own; Schedules skip them for turns created afterwards. Chores already
 * assigned stay as they are.
 */
export function UnavailableDates({
  actorId,
  today,
  ranges,
  nameOf,
  onChanged,
}: {
  actorId: string;
  today: IsoDate;
  ranges: readonly UnavailabilityView[];
  nameOf: (memberId: string) => string;
  onChanged: () => void;
}) {
  const formId = useId();
  const { show: showToast } = useToast();
  const [startsOn, setStartsOn] = useState<IsoDate>(today);
  const [endsOn, setEndsOn] = useState<IsoDate>(today);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const mine = ranges.filter((r) => r.memberId === actorId);
  const others = ranges.filter((r) => r.memberId !== actorId);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!isIsoDate(startsOn) || !isIsoDate(endsOn) || endsOn < startsOn || endsOn < today || endsOn > addDays(startsOn, 365)) {
      setError("Choose a range that ends today or later, with the end on or after the start, up to a year long.");
      document.getElementById(`${formId}-start`)?.focus();
      return;
    }
    setError(null);
    setBusy("add");
    const { error: failed } = await createClient().rpc("add_unavailability", {
      p_actor: actorId,
      p_today: today,
      p_starts_on: startsOn,
      p_ends_on: endsOn,
    });
    setBusy(null);
    if (failed) {
      setError(scheduleActionError(failed).message);
      return;
    }
    showToast({ text: `You're away ${rangeLabel({ startsOn, endsOn })}. New turns skip you then.` });
    onChanged();
  }

  async function remove(range: UnavailabilityView) {
    setBusy(range.id);
    const { error: failed } = await createClient().rpc("remove_unavailability", {
      p_actor: actorId,
      p_unavailability: range.id,
    });
    setBusy(null);
    if (failed) {
      showToast({ tone: "error", text: scheduleActionError(failed).message });
    } else {
      showToast({ text: `Removed ${rangeLabel(range)}.` });
    }
    onChanged();
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${formId}-heading`}>
      <h2 id={`${formId}-heading`} className="text-lg font-bold">
        Away dates
      </h2>
      <p className="text-sm text-muted">
        Schedules skip people on the days they&apos;re away when they create new turns. Chores already given out stay
        as they are.
      </p>

      {mine.length > 0 && (
        <ul className="flex flex-col gap-2">
          {mine.map((r) => (
            <li key={r.id} className="flex items-center gap-3 rounded-md bg-surface px-4 py-2 inset-shadow-ring">
              <span className="flex-1">You: {rangeLabel(r)}</span>
              <button
                type="button"
                className={button.ghost}
                disabled={busy !== null}
                onClick={() => void remove(r)}
                aria-label={`Remove ${rangeLabel(r)}`}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-muted">
          {others.map((r) => (
            <li key={r.id}>
              {nameOf(r.memberId)}: {rangeLabel(r)}
            </li>
          ))}
        </ul>
      )}

      <form noValidate onSubmit={add} className="flex flex-col gap-3 rounded-lg bg-canvas p-4">
        {error && <FormAlert>{error}</FormAlert>}
        <div className="grid gap-3 md:grid-cols-2">
          <Field
            id={`${formId}-start`}
            label="I'm away from"
            type="date"
            min={today}
            value={startsOn}
            onChange={(e) => {
              setStartsOn(e.target.value);
              if (endsOn < e.target.value) setEndsOn(e.target.value);
            }}
          />
          <Field
            id={`${formId}-end`}
            label="Until (inclusive)"
            type="date"
            min={startsOn}
            value={endsOn}
            onChange={(e) => setEndsOn(e.target.value)}
          />
        </div>
        <div>
          <button type="submit" className={button.secondary} disabled={busy !== null} aria-busy={busy === "add"}>
            Add away dates
          </button>
        </div>
      </form>
    </section>
  );
}
