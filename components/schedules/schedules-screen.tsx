"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  pauseScheduleAction,
  resumeScheduleAction,
  skipOccurrenceAction,
  unskipOccurrenceAction,
} from "@/app/h/[householdId]/schedules/actions";
import { useActingMember, type HouseholdSummary } from "@/components/household/acting-member";
import { useLiveData } from "@/components/household/live-updates";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Avatar } from "@/components/ui/avatar";
import { FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import { points, shortDate } from "@/lib/board";
import { householdToday } from "@/lib/household/today";
import type { IsoDate } from "@/lib/rules";
import {
  describeRecurrence,
  generateScheduledChores,
  loadSchedules,
  scheduleActionError,
  skipWindow,
  type BoardOccurrence,
  type ScheduleView,
  type SkipView,
  type Turn,
} from "@/lib/schedules";
import { ScheduleForm } from "./schedule-form";
import { UnavailableDates } from "./unavailable-dates";
import { UpgradePrompt } from "@/components/pro/upgrade-prompt";

/** An occurrence the Member asked to skip, waiting for confirmation. */
interface SkipDraft {
  schedule: ScheduleView;
  /** The occurrence's original date: what the database is asked to skip. */
  occurrenceOn: IsoDate;
  /** The date shown: a Chore's due date may have been moved since. */
  date: IsoDate;
  /** Whose turn it would be (a date still to come); null: Unassigned. */
  memberId: string | null;
  /** The Chore on the board, which comes off it; null for a date still to come. */
  choreId: string | null;
  /** The pending request the database said skipping would cancel: confirming cancels it. */
  request: { id: string; kind: "swap" | "cover" } | null;
}

async function load(household: Pick<HouseholdSummary, "id" | "isDemo" | "timeZone">) {
  const supabase = createClient();
  const today = householdToday(household);
  // The list previews turns after the generated weeks, so generate them first.
  await generateScheduledChores(supabase, household.id, today);
  return { today, ...(await loadSchedules(supabase, household.id, today)) };
}

/**
 * Schedules: each repeats one Chore, weekly on one day (free) or on chosen
 * days every few weeks (Household Pro), taking turns round its Rotation:
 * everyone in join order, or a Rotation group in its chosen order (Pro). The
 * board gets This week's and Next week's Chores; they are ordinary Chores
 * from then on. Every Member can declare dates they are away, which later
 * turns skip. Upcoming turns come from the database's own turn rules.
 * Household Pro adds skipping one occurrence (its turn is used up) and
 * pausing a Schedule (its next turn waits); both go through Server Actions
 * that check Household Pro before the database checks again.
 */
export function SchedulesScreen() {
  const { household, members, member, dataVersion } = useActingMember();
  const { id, isDemo, timeZone } = household;
  const { status, data, refetch } = useLiveData(
    useCallback(() => load({ id, isDemo, timeZone }), [id, isDemo, timeZone]),
    dataVersion,
  );
  const { show: showToast } = useToast();
  const [creating, setCreating] = useState(false);
  const [stopping, setStopping] = useState<ScheduleView | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const [skipping, setSkipping] = useState<SkipDraft | null>(null);
  const [skipError, setSkipError] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const me = member?.id ?? null;
  const archived = Boolean(household.archivedAt);
  const canManage = Boolean(me && household.pro && !archived);

  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const active = useMemo(() => members.filter((m) => !m.former), [members]);

  async function stop() {
    if (!me || !stopping) return;
    setBusy(true);
    const { error } = await createClient().rpc("stop_schedule", { p_actor: me, p_schedule: stopping.id });
    setBusy(false);
    if (error) {
      setStopError(scheduleActionError(error).message);
      return;
    }
    showToast({ text: `${stopping.name} is stopped. Chores already on the board stay.` });
    setStopping(null);
    void refetch();
  }

  async function skip() {
    if (!me || !skipping || !data) return;
    setBusy(true);
    setSkipError(null);
    let result;
    try {
      result = await skipOccurrenceAction({
        actorId: me,
        today: data.today,
        scheduleId: skipping.schedule.id,
        occurrenceOn: skipping.occurrenceOn,
        choreId: skipping.choreId,
        cancelRequestId: skipping.request?.id ?? null,
      });
    } catch {
      result = { ok: false as const, code: "failed" };
    }
    setBusy(false);
    if (!result.ok) {
      setSkipError(scheduleActionError({ message: result.code }).message);
      if (result.code === "occurrence_changed") void refetch();
      return;
    }
    if (result.status === "confirm") {
      setSkipping({ ...skipping, request: { id: result.requestId, kind: result.requestKind } });
      return;
    }
    showToast({
      text: `${skipping.schedule.name} on ${shortDate(skipping.date)} is skipped${skipping.choreId ? " and off the board" : ""}.`,
    });
    setSkipping(null);
    void refetch();
  }

  /** Runs a pause, resume or undo-skip, then refreshes; failures show as a toast. */
  async function act(key: string, run: () => Promise<{ ok: true } | { ok: false; code: string }>, done: string) {
    setWorking(key);
    let result;
    try {
      result = await run();
    } catch {
      result = { ok: false as const, code: "failed" };
    }
    setWorking(null);
    if (!result.ok) {
      showToast({ tone: "error", text: scheduleActionError({ message: result.code }).message });
      return;
    }
    showToast({ text: done });
    void refetch();
  }

  const running = data?.schedules.filter((s) => !s.stoppedAt) ?? [];
  const stopped = data?.schedules.filter((s) => s.stoppedAt) ?? [];

  return (
    <main id="main" className="mx-auto flex w-full max-w-[864px] flex-1 flex-col gap-8 px-4 pt-[18px] pb-28 md:px-8 md:pt-8 md:pb-12">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex-1 text-2xl font-bold">Schedules</h1>
        {me && data && !archived && (
          <button ref={addButton} type="button" className={button.primary} onClick={() => setCreating(true)}>
            <Icon name="plus" />
            New schedule
          </button>
        )}
      </div>

      <UpgradePrompt id="schedules">Household Pro adds Schedules on chosen weekdays or every few weeks, Rotation groups, and skip or pause.</UpgradePrompt>

      {status === "loading" ? (
        <p role="status" className="text-muted">
          Loading schedules…
        </p>
      ) : !data ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-muted">Couldn&apos;t load the schedules.</p>
          <button type="button" className={button.ghost} onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <>
          {status === "error" && (
            <p role="status" className="text-sm text-danger">
              Couldn&apos;t refresh. What you see may be out of date.
            </p>
          )}
          {archived && (
            <p className="rounded-md bg-subtle px-4 py-3 text-sm text-muted">
              This Household is archived: no Chores are created until it&apos;s restored, and nothing is created for
              the weeks in between.
            </p>
          )}

          <section className="flex flex-col gap-3" aria-labelledby="schedules-running">
            <h2 id="schedules-running" className="text-lg font-bold">
              Running
            </h2>
            {running.length === 0 ? (
              <p className="text-muted">
                No schedules yet. Set one up and its chore appears on the board when it&apos;s due, taking turns.
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {running.map((s) => (
                  <ScheduleCard
                    key={s.id}
                    schedule={s}
                    today={data.today}
                    upcoming={data.previews[s.id] ?? []}
                    nameOf={(memberId) => byId.get(memberId)?.displayName ?? "A former Member"}
                    colourOf={(memberId) => byId.get(memberId)?.colour ?? "m0"}
                    onStop={me ? () => setStopping(s) : undefined}
                    board={data.board[s.id] ?? []}
                    skips={data.skips[s.id] ?? []}
                    working={working}
                    onSkip={
                      canManage
                        ? (draft) => {
                            setSkipError(null);
                            setSkipping({ schedule: s, ...draft, request: null });
                          }
                        : undefined
                    }
                    onUnskip={
                      canManage
                        ? (occurrenceOn) =>
                            void act(
                              `unskip:${s.id}:${occurrenceOn}`,
                              () => unskipOccurrenceAction({ actorId: me!, today: data.today, scheduleId: s.id, occurrenceOn }),
                              `${s.name} on ${shortDate(occurrenceOn)} is back on.`,
                            )
                        : undefined
                    }
                    onPause={
                      canManage
                        ? () =>
                            void act(
                              `pause:${s.id}`,
                              () => pauseScheduleAction({ actorId: me!, scheduleId: s.id }),
                              `${s.name} is paused. Chores already on the board stay.`,
                            )
                        : undefined
                    }
                    onResume={
                      canManage
                        ? () =>
                            void act(
                              `resume:${s.id}`,
                              () => resumeScheduleAction({ actorId: me!, today: data.today, scheduleId: s.id }),
                              `${s.name} is running again from today.`,
                            )
                        : undefined
                    }
                  />
                ))}
              </ul>
            )}
          </section>

          {me && (
            <UnavailableDates
              actorId={me}
              today={data.today}
              ranges={data.unavailability}
              nameOf={(memberId) => byId.get(memberId)?.displayName ?? "A former Member"}
              onChanged={() => void refetch()}
            />
          )}

          {stopped.length > 0 && (
            <section className="flex flex-col gap-3" aria-labelledby="schedules-stopped">
              <h2 id="schedules-stopped" className="text-lg font-bold">
                Stopped
              </h2>
              <ul className="flex flex-col gap-2">
                {stopped.map((s) => (
                  <li key={s.id} className="rounded-md bg-subtle px-4 py-3 text-sm">
                    <span className="font-semibold">{s.name}</span>
                    <span className="text-muted">
                      {" "}
                      · {describeRecurrence(s.weekdays, s.intervalWeeks).toLowerCase()} · stopped{" "}
                      {shortDate(s.stoppedAt!.slice(0, 10))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {me && data && creating && (
        <ScheduleForm
          householdId={household.id}
          actorId={me}
          today={data.today}
          pro={Boolean(household.pro)}
          members={active}
          refreshKey={`${dataVersion}:${JSON.stringify(data.unavailability)}`}
          onClose={() => {
            setCreating(false);
            addButton.current?.focus();
          }}
          onSaved={(name) => {
            setCreating(false);
            addButton.current?.focus();
            showToast({ text: `${name} is scheduled. Its turns this week and next week are on the board.` });
            void refetch();
          }}
        />
      )}

      <AlertDialog
        open={stopping !== null}
        title={`Stop ${stopping?.name ?? "this schedule"}?`}
        cancelLabel="Keep it"
        confirmLabel="Stop schedule"
        busy={busy}
        onCancel={() => {
          setStopping(null);
          setStopError(null);
        }}
        onConfirm={() => void stop()}
      >
        <p>No more chores will be created from it. Chores already on the board stay as they are.</p>
        {stopError && (
          <div className="mt-3">
            <FormAlert>{stopError}</FormAlert>
          </div>
        )}
      </AlertDialog>

      <AlertDialog
        open={skipping !== null}
        title={`Skip ${skipping?.schedule.name ?? "this chore"} on ${skipping ? shortDate(skipping.date) : ""}?`}
        cancelLabel="Keep it"
        confirmLabel={skipping?.request ? "Skip and cancel the request" : "Skip it"}
        busy={busy}
        onCancel={() => {
          setSkipping(null);
          setSkipError(null);
        }}
        onConfirm={() => void skip()}
      >
        {skipping && (
          <>
            <p>
              {skipping.choreId
                ? "It comes off the board. Its turn was counted when it was added, so the turns after it stay as they are."
                : skipping.memberId
                  ? `No chore is created for that date. It still counts as ${byId.get(skipping.memberId)?.displayName ?? "their"}'s turn, so the turns after it stay as they are.`
                  : "No chore is created for that date. Nobody is available that day, so no turn is used up."}
            </p>
            {skipping.request && (
              <p className="mt-3 font-semibold">
                This chore is in a pending {skipping.request.kind} request. Skipping it cancels that request.
              </p>
            )}
          </>
        )}
        {skipError && (
          <div className="mt-3">
            <FormAlert>{skipError}</FormAlert>
          </div>
        )}
      </AlertDialog>
    </main>
  );
}

function ScheduleCard({
  schedule,
  today,
  upcoming,
  board,
  skips,
  working,
  nameOf,
  colourOf,
  onStop,
  onSkip,
  onUnskip,
  onPause,
  onResume,
}: {
  schedule: ScheduleView;
  today: IsoDate;
  /** Its next turns after Next week (skipped ones marked). */
  upcoming: Turn[];
  /** Its Chores on the board due today or later. */
  board: BoardOccurrence[];
  /** Its skips for today or later. */
  skips: SkipView[];
  /** The pause, resume or undo in progress, if any. */
  working: string | null;
  nameOf: (memberId: string) => string;
  colourOf: (memberId: string) => string;
  onStop?: () => void;
  /** Household Pro only. */
  onSkip?: (draft: { occurrenceOn: IsoDate; date: IsoDate; memberId: string | null; choreId: string | null }) => void;
  onUnskip?: (occurrenceOn: IsoDate) => void;
  onPause?: () => void;
  onResume?: () => void;
}) {
  const paused = Boolean(schedule.pausedAt);
  const details = [
    describeRecurrence(schedule.weekdays, schedule.intervalWeeks),
    schedule.startsOn > today ? `from ${shortDate(schedule.startsOn)}` : null,
    schedule.room,
    points(schedule.effort),
  ].filter(Boolean);
  const turnName = (memberId: string | null) => (memberId ? nameOf(memberId) : "Unassigned (nobody available)");
  const previewDates = new Set(upcoming.map((t) => t.date));
  // Skips the previews don't show: Chores taken off the board, and dates already reached.
  const otherSkips = skips.filter((k) => !previewDates.has(k.occurrenceOn));
  const undoable = new Map(skips.map((k) => [k.occurrenceOn, k.undoable]));

  // Skip only what the database accepts: from today up to a year ahead; later dates say when.
  const skipButton = (occurrenceOn: IsoDate, onClick: () => void) => {
    const open = skipWindow(occurrenceOn, today);
    if (open.canSkip) {
      return (
        <button type="button" className={button.ghost} onClick={onClick}>
          Skip
        </button>
      );
    }
    return open.opensOn ? <span className="text-xs">Can be skipped from {shortDate(open.opensOn)}</span> : null;
  };

  const undoButton = (date: IsoDate) =>
    onUnskip && undoable.get(date) ? (
      <button
        type="button"
        className={button.ghost}
        disabled={working === `unskip:${schedule.id}:${date}`}
        onClick={() => onUnskip(date)}
      >
        Undo skip
      </button>
    ) : null;

  return (
    <li className="flex flex-col gap-3 rounded-lg bg-surface p-4 inset-shadow-ring">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1">
          <h3 className="font-bold">
            {schedule.name}
            {paused && <span className="ml-2 rounded-full bg-subtle px-2 py-0.5 text-sm font-semibold text-muted">Paused</span>}
          </h3>
          <p className="text-sm text-muted">{details.join(" · ")}</p>
          {schedule.notes && <p className="mt-1 text-sm">{schedule.notes}</p>}
        </div>
        {paused && onResume && (
          <button type="button" className={button.secondary} disabled={working === `resume:${schedule.id}`} onClick={onResume}>
            Resume
          </button>
        )}
        {!paused && onPause && (
          <button type="button" className={button.secondary} disabled={working === `pause:${schedule.id}`} onClick={onPause}>
            Pause
          </button>
        )}
        {onStop && (
          <button type="button" className={button.secondary} onClick={onStop}>
            Stop
          </button>
        )}
      </div>
      {paused && (
        <p className="rounded-md bg-subtle px-4 py-3 text-sm text-muted">
          Paused: no new chores are created and the next turn waits. Chores already on the board stay; skip them one by
          one if they shouldn&apos;t happen. Resuming carries on from that day, without catching up on the dates in
          between.
        </p>
      )}
      <div>
        <p className="mb-2 text-sm font-semibold">
          {schedule.isGeneral ? "Taking turns (everyone, and anyone who joins)" : "Rotation group, in turn order"}
        </p>
        {schedule.slots.length === 0 ? (
          <p className="text-sm text-muted">Nobody: its chores are created Unassigned.</p>
        ) : (
          <ol className="flex flex-wrap gap-2">
            {schedule.slots.map((slot) => (
              <li key={slot.memberId} className="flex items-center gap-1.5 rounded-full bg-subtle py-1 pr-3 pl-1 text-sm">
                <Avatar name={nameOf(slot.memberId)} colour={colourOf(slot.memberId)} size={24} />
                {nameOf(slot.memberId)}
              </li>
            ))}
          </ol>
        )}
      </div>
      {onSkip && (board.length > 0 || otherSkips.length > 0) && (
        <div>
          <p className="mb-1 text-sm font-semibold">On the board</p>
          <ul className="flex flex-col gap-1 text-sm text-muted">
            {board.map((c) => (
              <li key={c.choreId} className="flex flex-wrap items-center gap-2">
                <span className="flex-1">
                  {shortDate(c.dueDate)}: {turnName(c.assigneeId)}
                  {c.done && " · done"}
                </span>
                {!c.done &&
                  skipButton(c.occurrenceOn, () =>
                    onSkip({ occurrenceOn: c.occurrenceOn, date: c.dueDate, memberId: c.assigneeId, choreId: c.choreId }),
                  )}
              </li>
            ))}
            {otherSkips.map((k) => (
              <li key={k.occurrenceOn} className="flex flex-wrap items-center gap-2">
                <span className="flex-1">{shortDate(k.occurrenceOn)}: skipped</span>
                {undoButton(k.occurrenceOn)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {upcoming.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-semibold">Coming up after next week</p>
          <ul className="flex flex-col gap-1 text-sm text-muted">
            {upcoming.map((turn) => (
              <li key={turn.date} className="flex flex-wrap items-center gap-2">
                <span className="flex-1">
                  {shortDate(turn.date)}:{" "}
                  {turn.skipped
                    ? `skipped${turn.memberId ? ` (counts as ${nameOf(turn.memberId)}'s turn)` : ""}`
                    : turnName(turn.memberId)}
                </span>
                {turn.skipped
                  ? undoButton(turn.date)
                  : onSkip && skipButton(turn.date, () => onSkip({ occurrenceOn: turn.date, date: turn.date, memberId: turn.memberId, choreId: null }))}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}
