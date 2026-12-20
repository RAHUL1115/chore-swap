"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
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
  type ScheduleView,
  type Turn,
} from "@/lib/schedules";
import { ScheduleForm } from "./schedule-form";
import { UnavailableDates } from "./unavailable-dates";
import { UpgradePrompt } from "@/components/pro/upgrade-prompt";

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
  const addButton = useRef<HTMLButtonElement>(null);
  const me = member?.id ?? null;
  const archived = Boolean(household.archivedAt);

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
    </main>
  );
}

function ScheduleCard({
  schedule,
  today,
  upcoming,
  nameOf,
  colourOf,
  onStop,
}: {
  schedule: ScheduleView;
  today: IsoDate;
  /** Its next turns after Next week. */
  upcoming: Turn[];
  nameOf: (memberId: string) => string;
  colourOf: (memberId: string) => string;
  onStop?: () => void;
}) {
  const turns = upcoming;
  const details = [
    describeRecurrence(schedule.weekdays, schedule.intervalWeeks),
    schedule.startsOn > today ? `from ${shortDate(schedule.startsOn)}` : null,
    schedule.room,
    points(schedule.effort),
  ].filter(Boolean);

  return (
    <li className="flex flex-col gap-3 rounded-lg bg-surface p-4 inset-shadow-ring">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1">
          <h3 className="font-bold">{schedule.name}</h3>
          <p className="text-sm text-muted">{details.join(" · ")}</p>
          {schedule.notes && <p className="mt-1 text-sm">{schedule.notes}</p>}
        </div>
        {onStop && (
          <button type="button" className={button.secondary} onClick={onStop}>
            Stop
          </button>
        )}
      </div>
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
      {turns.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-semibold">Coming up after next week</p>
          <ul className="text-sm text-muted">
            {turns.map((turn) => (
              <li key={turn.date}>
                {shortDate(turn.date)}: {turn.memberId ? nameOf(turn.memberId) : "Unassigned (nobody available)"}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}
