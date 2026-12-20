"use client";

import { useCallback, useEffect, useId, useState, useSyncExternalStore } from "react";
import { useActingMember } from "@/components/household/acting-member";
import { useLiveData } from "@/components/household/live-updates";
import { UpgradePrompt } from "@/components/pro/upgrade-prompt";
import { FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";
import { createClient } from "@/lib/supabase/client";
import { saveWeeklyGoal } from "@/lib/goal/actions";
import { goalActionError, goalDraft, loadGoalData, type GoalError } from "@/lib/goal";
import {
  celebrationMoment,
  effectiveGoal,
  GOAL_LIMITS,
  goalProgress,
  shouldRecordReached,
  type CelebrationMoment,
  type GoalChore,
  type IsoDate,
} from "@/lib/rules";

/** Targets a Pro Household can pick from (the database accepts any whole percent from 1 to 100). */
const TARGETS = [50, 60, 70, 75, 80, 85, 90, 95, 100];

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
function subscribeMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    // Server render: assume reduced motion, so nothing moves before the browser says it may.
    () => true,
  );
}

/**
 * The weekly goal on the board (stories 20–22, 24): opt in once per week,
 * progress as text beside a bar, Unassigned chores counted. The basic 100%
 * goal is free; a custom target and an agreed reward are Household Pro.
 * Reaching this week's goal shows a celebration once to each Member who
 * hasn't opted out, still instead of moving if they or their device ask for
 * reduced motion.
 */
export function WeeklyGoal({
  chores,
  week,
  thisWeek,
  today,
}: {
  /** The board's Chores (This week and Next week). */
  chores: readonly GoalChore[];
  /** The week the board shows. */
  week: IsoDate;
  thisWeek: IsoDate;
  today: IsoDate;
}) {
  const { household, member, dataVersion } = useActingMember();
  const memberId = member?.id ?? null;
  const { data, refetch } = useLiveData(
    useCallback(() => loadGoalData(createClient(), household.id, memberId, thisWeek), [household.id, memberId, thisWeek]),
    dataVersion,
  );
  const prefersReducedMotion = usePrefersReducedMotion();
  const [editing, setEditing] = useState(false);
  // The celebration this tab is showing (it stays until dismissed, even once marked seen).
  const [showing, setShowing] = useState<{ goalId: string; moment: Exclude<CelebrationMoment, null> } | null>(null);
  const [recorded, setRecorded] = useState<string | null>(null);

  const pro = Boolean(household.pro);
  const archived = Boolean(household.archivedAt);
  const isCurrentWeek = week === thisWeek;
  const goal = data?.goals.find((g) => g.weekStart === week);
  const active = Boolean(goal?.active);
  const counted = effectiveGoal(goal ?? { targetPercent: GOAL_LIMITS.basicTarget, reward: null }, pro);
  const progress = goalProgress(chores, week, counted.targetPercent);
  const celebrated = Boolean(goal?.celebratedAt);

  // Ask the database to record a reached goal; it checks for itself and records it at most once.
  const needsRecord =
    Boolean(memberId) && !archived && shouldRecordReached({ isCurrentWeek, active, reached: progress.reached, celebrated });
  const recordKey = needsRecord && goal ? `${goal.id}:${progress.done}:${progress.total}` : null;
  useEffect(() => {
    if (!recordKey || recordKey === recorded || !memberId) return;
    let cancelled = false;
    void (async () => {
      setRecorded(recordKey);
      await createClient().rpc("record_goal_reached", { p_actor: memberId, p_today: today });
      if (!cancelled) await refetch();
    })();
    return () => {
      cancelled = true;
    };
  }, [recordKey, recorded, memberId, today, refetch]);

  const moment =
    goal && data
      ? celebrationMoment({
          isCurrentWeek,
          reached: progress.reached,
          celebrated,
          seen: data.seenGoalIds.includes(goal.id),
          showCelebrations: data.preferences.showCelebrations,
          reduceMotion: data.preferences.reduceMotion,
          prefersReducedMotion,
        })
      : null;
  // Show it once: mark it seen for this Member (any device) as it appears.
  // Duplicate live events re-run this harmlessly: it's already showing.
  useEffect(() => {
    if (!moment || !goal || !memberId || showing?.goalId === goal.id) return;
    void (async () => {
      setShowing({ goalId: goal.id, moment });
      await createClient().rpc("mark_celebration_seen", { p_actor: memberId, p_week_start: goal.weekStart });
    })();
  }, [moment, goal, memberId, showing]);

  if (!data) return null;
  // Once shown it stays until closed: an undo then redo in this tab never shows it twice.
  const celebration = showing && goal && showing.goalId === goal.id ? showing.moment : null;
  const weekWord = isCurrentWeek ? "this week" : "next week";

  return (
    <section aria-labelledby="goal-heading" className="rounded-lg bg-surface p-4 shadow-card md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="goal-heading" className="text-md font-bold">
          {active ? `Goal ${weekWord}: ${counted.targetPercent}%` : "Weekly goal"}
        </h2>
        {!archived && memberId && !editing && (
          <button type="button" className={button.ghost} onClick={() => setEditing(true)}>
            {active ? "Change goal" : `Set a goal for ${weekWord}`}
          </button>
        )}
      </div>

      {celebration && (
        <Celebration
          moment={celebration}
          reward={counted.reward}
          onDismiss={() => setShowing(null)}
        />
      )}

      {editing ? (
        <GoalForm
          week={week}
          weekWord={weekWord}
          today={today}
          memberId={memberId!}
          pro={pro}
          draft={goalDraft(data.goals, week)}
          canStop={active}
          onDone={async () => {
            setEditing(false);
            await refetch();
          }}
        />
      ) : active ? (
        <GoalProgress progress={progress} target={counted.targetPercent} reward={counted.reward} />
      ) : (
        <p className="mt-1 text-sm text-muted">
          Opt in to a shared goal for {weekWord}: finish the planned effort together, Unassigned chores included.
        </p>
      )}

      {memberId && <CelebrationSettings memberId={memberId} preferences={data.preferences} onSaved={refetch} />}
    </section>
  );
}

function GoalProgress({
  progress,
  target,
  reward,
}: {
  progress: ReturnType<typeof goalProgress>;
  target: number;
  reward: string | null;
}) {
  if (progress.empty) {
    return (
      <p className="mt-2 text-sm text-muted">
        Nothing is planned for this week yet. Progress starts once chores are added.
      </p>
    );
  }
  return (
    <div className="mt-2">
      <div className="relative h-3 overflow-hidden rounded-full bg-subtle" aria-hidden="true">
        <span
          className="block h-full rounded-full bg-primary transition-[width] duration-(--duration-bar)"
          style={{ width: `${Math.min(progress.percent, 100)}%` }}
        />
        {target < 100 && (
          <span className="absolute inset-y-0 w-0.5 bg-ink/60" style={{ left: `${target}%` }} />
        )}
      </div>
      <p className="mt-2 text-sm">
        <span className="font-bold">{progress.percent}% done</span>: {progress.done} of {progress.total} effort points,
        Unassigned chores included.{" "}
        {progress.reached ? <span className="font-bold text-primary">Goal reached!</span> : `Goal: ${target}%.`}
      </p>
      {reward && (
        <p className="mt-1 text-sm text-muted">
          <span className="font-semibold text-ink">Reward:</span> {reward}
        </p>
      )}
    </div>
  );
}

const BURST = [
  { x: "-120px", y: "-40px", c: "bg-m1-fg" },
  { x: "-70px", y: "-70px", c: "bg-m2-fg" },
  { x: "0px", y: "-84px", c: "bg-m3-fg" },
  { x: "70px", y: "-70px", c: "bg-m4-fg" },
  { x: "120px", y: "-40px", c: "bg-m5-fg" },
  { x: "-100px", y: "30px", c: "bg-m6-fg" },
  { x: "100px", y: "30px", c: "bg-m7-fg" },
  { x: "0px", y: "50px", c: "bg-m8-fg" },
];

/** The celebration moment: text first, a short burst only when motion is welcome. */
function Celebration({
  moment,
  reward,
  onDismiss,
}: {
  moment: "animated" | "still";
  reward: string | null;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      className={`relative mt-3 flex items-start gap-3 overflow-hidden rounded-xl bg-accent px-4 py-3 ${
        moment === "animated" ? "animate-pop-late" : ""
      }`}
    >
      {moment === "animated" && (
        <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-1/2">
          {BURST.map((d) => (
            <span
              key={`${d.x}${d.y}`}
              className={`absolute size-2 rounded-full ${d.c} animate-burst`}
              style={{ "--x": d.x, "--y": d.y } as React.CSSProperties}
            />
          ))}
        </span>
      )}
      <Icon name="done" />
      <div className="flex-1">
        <p className="font-bold">You reached this week&apos;s goal together!</p>
        <p className="text-sm">
          {reward ? `Time for the reward: ${reward}.` : "Nice work, everyone. Enjoy the extra time."}
        </p>
      </div>
      <button type="button" className={button.ghost} onClick={onDismiss}>
        Close
      </button>
    </div>
  );
}

function GoalForm({
  week,
  weekWord,
  today,
  memberId,
  pro,
  draft,
  canStop,
  onDone,
}: {
  week: IsoDate;
  weekWord: string;
  today: IsoDate;
  memberId: string;
  pro: boolean;
  draft: { targetPercent: number; reward: string | null };
  canStop: boolean;
  onDone: () => Promise<void>;
}) {
  const id = useId();
  const [target, setTarget] = useState(pro ? draft.targetPercent : GOAL_LIMITS.basicTarget);
  const [reward, setReward] = useState(pro ? (draft.reward ?? "") : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<GoalError | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    const result = await saveWeeklyGoal({
      actorId: memberId,
      today,
      weekStart: week,
      targetPercent: target,
      reward: reward.trim() || null,
    });
    setBusy(false);
    if (!result.ok) return setError(result.error);
    await onDone();
  }

  async function stop() {
    setBusy(true);
    setError(null);
    const { error: failed } = await createClient().rpc("stop_weekly_goal", {
      p_actor: memberId,
      p_today: today,
      p_week_start: week,
    });
    setBusy(false);
    if (failed) return setError(goalActionError(failed));
    await onDone();
  }

  return (
    <form
      className="mt-3 flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="text-sm text-muted">
        Progress is the effort done out of all effort planned for {weekWord}, Unassigned chores included. Weekly totals
        don&apos;t change.
      </p>
      <div>
        <label htmlFor={`${id}-target`} className="mb-2 block text-sm font-semibold">
          Target
        </label>
        <select
          id={`${id}-target`}
          value={target}
          disabled={!pro || busy}
          aria-describedby={error?.field === "targetPercent" ? `${id}-target-error` : undefined}
          onChange={(e) => setTarget(Number(e.target.value))}
          className="block min-h-12 w-full rounded-sm border border-line-strong bg-surface px-3.5 text-md disabled:opacity-60"
        >
          {(pro ? TARGETS : [GOAL_LIMITS.basicTarget]).map((t) => (
            <option key={t} value={t}>
              {t}% of planned effort
            </option>
          ))}
        </select>
        {error?.field === "targetPercent" && (
          <p id={`${id}-target-error`} className="mt-2 text-sm font-semibold text-danger">
            {error.message}
          </p>
        )}
      </div>
      <div>
        <label htmlFor={`${id}-reward`} className="mb-2 block text-sm font-semibold">
          Agreed reward (optional)
        </label>
        <input
          id={`${id}-reward`}
          value={reward}
          maxLength={GOAL_LIMITS.rewardMax}
          disabled={!pro || busy}
          placeholder="For example: we choose movie night"
          aria-invalid={error?.field === "reward" ? true : undefined}
          aria-describedby={`${id}-reward-hint`}
          onChange={(e) => setReward(e.target.value)}
          className="block min-h-12 w-full rounded-sm border border-line-strong bg-surface px-3.5 text-md placeholder:text-muted disabled:opacity-60 aria-invalid:border-2 aria-invalid:border-danger"
        />
        <p id={`${id}-reward-hint`} className={`mt-2 text-sm ${error?.field === "reward" ? "font-semibold text-danger" : "text-muted"}`}>
          {error?.field === "reward" ? error.message : "Something to do together, not money."}
        </p>
      </div>
      {!pro && (
        <UpgradePrompt id="goal">The basic 100% goal is free. Household Pro adds your own target and an agreed reward.</UpgradePrompt>
      )}
      {error && !error.field && <FormAlert>{error.message}</FormAlert>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className={button.primary} disabled={busy}>
          {canStop ? "Save goal" : `Start goal for ${weekWord}`}
        </button>
        <button type="button" className={button.secondary} disabled={busy} onClick={() => void onDone()}>
          Cancel
        </button>
        {canStop && (
          <button type="button" className={button.ghost} disabled={busy} onClick={() => void stop()}>
            Turn off for {weekWord}
          </button>
        )}
      </div>
    </form>
  );
}

/** This Member's own choices: celebrations on or off, and reduced motion. */
function CelebrationSettings({
  memberId,
  preferences,
  onSaved,
}: {
  memberId: string;
  preferences: { showCelebrations: boolean; reduceMotion: boolean };
  onSaved: () => Promise<boolean>;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(next: { showCelebrations: boolean; reduceMotion: boolean }) {
    setBusy(true);
    setFailed(false);
    const { error } = await createClient().rpc("set_celebration_preferences", {
      p_actor: memberId,
      p_show_celebrations: next.showCelebrations,
      p_reduce_motion: next.reduceMotion,
    });
    await onSaved();
    setBusy(false);
    setFailed(Boolean(error));
  }

  return (
    <details className="mt-3 text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-primary">
        My celebration settings
      </summary>
      <div className="flex flex-col gap-2 pb-1">
        <label htmlFor={`${id}-show`} className="flex min-h-11 items-center gap-3">
          <input
            id={`${id}-show`}
            type="checkbox"
            className="size-5 accent-primary"
            checked={preferences.showCelebrations}
            disabled={busy}
            onChange={(e) => void save({ ...preferences, showCelebrations: e.target.checked })}
          />
          Show me celebrations when we reach a goal
        </label>
        <label htmlFor={`${id}-motion`} className="flex min-h-11 items-center gap-3">
          <input
            id={`${id}-motion`}
            type="checkbox"
            className="size-5 accent-primary"
            checked={preferences.reduceMotion}
            disabled={busy}
            onChange={(e) => void save({ ...preferences, reduceMotion: e.target.checked })}
          />
          Reduce motion (your device&apos;s setting is always respected)
        </label>
        {failed && <FormAlert>We couldn&apos;t save your settings. Check your connection and try again.</FormAlert>}
      </div>
    </details>
  );
}
