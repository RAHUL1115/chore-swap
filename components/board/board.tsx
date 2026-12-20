"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { useActingMember } from "@/components/household/acting-member";
import { useInvites } from "@/components/household/invites";
import { TimeZonePrompt } from "@/components/household/time-zone-prompt";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { FormAlert } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import {
  boardWeeks,
  buildBoard,
  choreSaveError,
  initialWeek,
  points,
  shortDate,
  weekRange,
  type BoardChore,
  type BoardMember,
  type BoardRow,
  type StatusFilter,
  type Whose,
} from "@/lib/board";
import { weekStart, type IsoDate } from "@/lib/rules";
import { calendarZoneLabel } from "@/lib/household/today";
import { choreHooks } from "@/lib/tour";
import { AssignForm } from "./assign-form";
import { ChoreForm, type SavedChore } from "./chore-form";
import { ChoreRow, type RowAction } from "./chore-row";
import { useBoardData } from "./use-board-data";
import { WorkloadPanel } from "./workload-panel";
import { Badges } from "@/components/badges/badges";
import { WeeklyGoal } from "@/components/goal/weekly-goal";

type Dialog =
  | { kind: "add" }
  | { kind: "edit"; choreId: string }
  | { kind: "assign"; choreId: string }
  | { kind: "delete"; choreId: string }
  | { kind: "confirm-complete"; choreId: string };

export interface BoardProps {
  /**
   * The swap flow's entry point (T8): called from a row's Swap button or menu
   * with the Chore to start from. While it's missing, no swap controls show.
   */
  onRequestSwap?: (chore: BoardChore, returnFocusTo: HTMLElement | null) => void;
  /**
   * The Cover request flow's entry point: called from the menu of one of the
   * acting Member's unfinished Chores. While it's missing, no cover controls show.
   */
  onRequestCover?: (chore: BoardChore, returnFocusTo: HTMLElement | null) => void;
  /** Where a "Swap pending" / "Cover pending" / "Needs your reply" badge links (Requests). */
  requestHref?: (requestId: string) => string;
  /** T8: a "Request a swap" control for the edit panel's "Who's doing it" box. */
  renderSwapEntry?: (chore: BoardChore) => ReactNode;
}

/** The board: the week's Chores by day, the Unassigned group and everyone's Weekly totals. */
export function Board({ onRequestSwap, onRequestCover, requestHref, renderSwapEntry }: BoardProps) {
  const { household, members: householdMembers, member, dataVersion } = useActingMember();
  const { status, data, refetch } = useBoardData(household, dataVersion);
  const invites = useInvites();

  const [whose, setWhose] = useState<Whose>("everyone");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [chosenWeek, setChosenWeek] = useState<IsoDate | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busyChore, setBusyChore] = useState<string | null>(null);
  const { show: showToast, dismiss: dismissToast } = useToast();
  const returnFocus = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const members = useMemo<BoardMember[]>(
    () => householdMembers.map((m) => ({ id: m.id, displayName: m.displayName, colour: m.colour, former: m.former })),
    [householdMembers],
  );
  const actingMemberId = member?.id ?? null;
  const archived = Boolean(household.archivedAt);

  if (!data) {
    return (
      <BoardMain>
        {status === "error" ? (
          <div className="flex flex-col items-start gap-4">
            <FormAlert>We couldn&apos;t load the board. Check your connection and try again.</FormAlert>
            <button type="button" className={button.primary} onClick={() => void refetch()}>
              Try again
            </button>
          </div>
        ) : (
          <p role="status" className="py-12 text-center text-muted">
            Loading the board…
          </p>
        )}
      </BoardMain>
    );
  }

  const today = data.today;
  const { thisWeek, nextWeek } = boardWeeks(today);
  const week =
    chosenWeek === thisWeek || chosenWeek === nextWeek
      ? chosenWeek
      : initialWeek({ isDemo: household.isDemo, today, choreDates: data.chores.map((c) => c.dueDate) });
  const weekLabel = week === thisWeek ? "This week" : "Next week";
  const zoneLabel = calendarZoneLabel(household);
  const board = buildBoard({
    chores: data.chores,
    members,
    pendingRequests: data.pendingRequests,
    actingMemberId,
    today,
    weekStart: week,
    whose,
    status: statusFilter,
    isDemo: household.isDemo,
  });
  const tourHooks = household.isDemo
    ? choreHooks([...board.days.flatMap((d) => d.rows), ...board.unassigned.rows], householdMembers)
    : {};
  const findChore = (id: string) => data.chores.find((c) => c.id === id);
  const inPending = (id: string) =>
    data.pendingRequests.some((r) => r.offeredChoreId === id || r.requestedChoreId === id);

  function open(next: Dialog, from: HTMLElement | null) {
    returnFocus.current = from;
    dismissToast();
    setDialog(next);
  }

  function close() {
    setDialog(null);
    const target = returnFocus.current;
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus();
      else heading.current?.focus();
    });
  }

  /** After a failed save, re-fetch so the board shows what's really stored. */
  const failed = () => void refetch();

  async function setDone(chore: BoardChore, done: boolean) {
    if (!actingMemberId) return;
    setBusyChore(chore.id);
    const { error } = await createClient().rpc("set_done", {
      p_actor: actingMemberId,
      p_chore: chore.id,
      p_done: done,
    });
    await refetch();
    setBusyChore(null);
    if (error) {
      showToast({
        tone: "error",
        text: `${choreSaveError(error).message} Your board hasn't changed.`,
        action: { label: "Try again", onClick: () => void setDone(chore, done) },
      });
      return;
    }
    showToast(
      done
        ? {
            text: `${chore.name} marked complete.`,
            action: { label: "Undo", onClick: () => void setDone(chore, false) },
          }
        : { text: `${chore.name} is back on the list.` },
    );
  }

  async function deleteChore(chore: BoardChore) {
    if (!actingMemberId) return;
    setBusyChore(chore.id);
    const { error } = await createClient().rpc("delete_chore", { p_actor: actingMemberId, p_chore: chore.id });
    await refetch();
    setBusyChore(null);
    close();
    if (error) {
      showToast({
        tone: "error",
        text: `${choreSaveError(error).message} Your board hasn't changed.`,
        action: { label: "Try again", onClick: () => void deleteChore(chore) },
      });
      return;
    }
    showToast({ text: `${chore.name} deleted.` });
  }

  function onRowAction(row: BoardRow, action: RowAction, from: HTMLElement | null) {
    const { chore } = row;
    switch (action) {
      case "details":
      case "edit":
        return open({ kind: "edit", choreId: chore.id }, from);
      case "assign":
        return open({ kind: "assign", choreId: chore.id }, from);
      case "delete":
        return open({ kind: "delete", choreId: chore.id }, from);
      case "request-swap":
        return onRequestSwap?.(chore, from);
      case "request-cover":
        return onRequestCover?.(chore, from);
      case "toggle-done":
        // Completing a Chore in a pending request cancels it: say so first.
        if (!chore.done && row.badge) return open({ kind: "confirm-complete", choreId: chore.id }, from);
        return void setDone(chore, !chore.done);
    }
  }

  async function afterChoreSaved(saved: SavedChore, added: boolean) {
    await refetch();
    setChosenWeek(weekStart(saved.dueDate));
    close();
    showToast({
      text: added
        ? `${saved.name} added ${saved.assigneeName ? `for ${saved.assigneeName}` : "as unassigned"}.`
        : `Changes to ${saved.name} saved.`,
    });
  }

  const dialogChore = dialog && dialog.kind !== "add" ? findChore(dialog.choreId) : undefined;
  const rowProps = (row: BoardRow) => ({
    row,
    busy: busyChore === row.chore.id,
    canRequestSwap: Boolean(onRequestSwap),
    canRequestCover: Boolean(onRequestCover),
    requestHref,
    tourHook: tourHooks[row.chore.id],
    onAction: (action: RowAction, from: HTMLElement | null) => onRowAction(row, action, from),
  });
  const segment = (pressed: boolean) =>
    `min-h-11 flex-1 rounded-seg px-3 whitespace-nowrap text-sm font-semibold transition-[background,box-shadow] duration-(--duration-select) md:flex-none ${
      pressed ? "bg-surface text-ink shadow-seg-on" : "text-muted hover:text-ink"
    }`;

  return (
    <BoardMain>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_320px] md:gap-x-8 md:gap-y-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <TimeZonePrompt />
        {/* Week header */}
        <section className="flex flex-col gap-4 md:col-start-1">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold md:text-3xl">
                {weekLabel}
              </h1>
              <p className="text-muted">
                {weekRange(week)}
                {zoneLabel && <span className="whitespace-nowrap"> · {zoneLabel}</span>}
              </p>
              {/* The phone's tab bar has no room for Schedules. */}
              <Link
                href={`/h/${household.id}/schedules`}
                className="mt-1 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary md:hidden"
              >
                <Icon name="repeat" small />
                Weekly schedules
              </Link>
            </div>
            <div className="flex items-center gap-3">
              <div role="group" aria-label="Week" className="flex rounded-sm bg-subtle p-1">
                {[
                  { label: "This week", value: thisWeek },
                  { label: "Next week", value: nextWeek },
                ].map((w) => (
                  <button
                    key={w.value}
                    type="button"
                    className={segment(week === w.value)}
                    aria-pressed={week === w.value}
                    onClick={() => setChosenWeek(w.value)}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`${button.primary} max-md:hidden`}
                onClick={(e) => open({ kind: "add" }, e.currentTarget)}
                disabled={!actingMemberId || archived}
              >
                <Icon name="plus" />
                Add chore
              </button>
            </div>
          </div>

          {archived && (
            <p role="status" className="rounded-lg bg-subtle p-4 font-semibold">
              This Household is archived: its history stays, and nothing new can be added until everyone agrees to
              restore it on the Household screen.
            </p>
          )}

          <WeeklyGoal chores={data.chores} week={week} thisWeek={thisWeek} today={today} />
          <Badges />

          {board.progress.count > 0 && (
            <div>
              <div className="flex flex-wrap justify-between gap-2 text-sm">
                <p className="font-bold">
                  {board.progress.done} of {board.progress.count} chores complete
                </p>
                <p className="text-muted">{points(board.progress.effortAssigned)} assigned</p>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-primary transition-[width] delay-180 duration-(--duration-select)"
                  style={{ width: `${(board.progress.done / board.progress.count) * 100}%` }}
                />
              </div>
            </div>
          )}

          {board.allDone && (
            <p className="flex items-center gap-3 rounded-xl bg-accent px-5 py-4 text-md font-bold">
              <Icon name="done" />
              All done for the week! Enjoy the extra time.
            </p>
          )}

          {status === "error" && (
            <div className="flex flex-wrap items-center gap-3">
              <FormAlert>We couldn&apos;t refresh the board, so it may be out of date.</FormAlert>
              <button type="button" className={button.secondary} onClick={() => void refetch()}>
                Try again
              </button>
            </div>
          )}
        </section>

        {/* Workload: beside the board on desktop, under the week header on phone. */}
        <aside className="md:col-start-2 md:row-span-2 md:row-start-1">
          <WorkloadPanel
            workload={board.workload}
            unassignedEffort={board.unassigned.effort}
            actingMemberId={actingMemberId}
            weekLabel={weekLabel}
          />
        </aside>

        {/* Chores */}
        <section aria-label="Chores" className="flex flex-col gap-5 md:col-start-1">
          {board.empty !== "empty-week" && board.empty !== "new-household" && (
            <div className="flex flex-wrap gap-3">
              <div role="group" aria-label="Whose chores" className="flex flex-1 rounded-sm bg-subtle p-1 md:flex-none">
                {(["everyone", "mine"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={segment(whose === v)}
                    aria-pressed={whose === v}
                    onClick={() => setWhose(v)}
                  >
                    {v === "everyone" ? "Everyone" : "Mine"}
                  </button>
                ))}
              </div>
              <div role="group" aria-label="Status" className="flex flex-1 rounded-sm bg-subtle p-1 md:flex-none">
                {(["all", "todo", "done"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={segment(statusFilter === v)}
                    aria-pressed={statusFilter === v}
                    onClick={() => setStatusFilter(v)}
                  >
                    {{ all: "All", todo: "To do", done: "Done" }[v]}
                  </button>
                ))}
              </div>
            </div>
          )}

          {board.empty === "new-household" && (
            <EmptyCard
              title={`Welcome to ${household.name}.`}
              text="It's just you so far. Invite the people you live with, then add the chores you share."
              action={
                <div className="flex flex-wrap justify-center gap-3">
                  {invites.canInvite && (
                    <button
                      type="button"
                      className={button.primary}
                      onClick={(e) => invites.open(e.currentTarget)}
                    >
                      <Icon name="invite" />
                      Invite people
                    </button>
                  )}
                  <button
                    type="button"
                    className={invites.canInvite ? button.secondary : button.primary}
                    onClick={(e) => open({ kind: "add" }, e.currentTarget)}
                  >
                    <Icon name="plus" />
                    Add a chore
                  </button>
                </div>
              }
            />
          )}
          {board.empty === "empty-week" && (
            <EmptyCard
              title="A fresh week awaits."
              text={`Nothing is planned for ${weekRange(week)} yet.`}
              action={
                <button
                  type="button"
                  className={button.primary}
                  onClick={(e) => open({ kind: "add" }, e.currentTarget)}
                >
                  <Icon name="plus" />
                  Add a chore
                </button>
              }
            />
          )}
          {board.empty === "mine-clear" && (
            <EmptyCard
              title={`You're all clear ${weekLabel.toLowerCase()}.`}
              text="Try a different status, or look at everyone's chores."
              action={
                <button type="button" className={button.secondary} onClick={() => setWhose("everyone")}>
                  View everyone&apos;s chores
                </button>
              }
            />
          )}
          {board.empty === "no-match" && (
            <EmptyCard
              title="No chores match these filters."
              text="Try a different status."
              action={
                <button
                  type="button"
                  className={button.secondary}
                  onClick={() => {
                    setWhose("everyone");
                    setStatusFilter("all");
                  }}
                >
                  Clear filters
                </button>
              }
            />
          )}

          {board.days.map((day) => {
            const isToday = day.date === today;
            return (
              <section
                key={day.date}
                className="md:grid md:grid-cols-[76px_minmax(0,1fr)] md:gap-2"
                aria-labelledby={`day-${day.date}`}
              >
                <h2
                  id={`day-${day.date}`}
                  className="mb-2 flex items-baseline gap-2 md:mb-0 md:flex-col md:gap-0 md:pt-2"
                >
                  <span className={`text-base font-semibold ${isToday ? "text-primary" : "text-muted"}`}>
                    {day.label.weekday}
                  </span>
                  <span className="text-md font-bold md:text-day">{day.label.day}</span>
                  {isToday && <span className="text-sm font-bold text-primary">Today</span>}
                </h2>
                <ul className="divide-y divide-line rounded-lg bg-surface shadow-card">
                  {day.rows.map((row) => (
                    <ChoreRow key={row.chore.id} {...rowProps(row)} />
                  ))}
                </ul>
              </section>
            );
          })}

          {board.unassigned.rows.length > 0 && (
            <section aria-labelledby="unassigned-heading">
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <h2 id="unassigned-heading" className="text-lg font-bold">
                  Unassigned
                </h2>
                <p className="text-sm text-muted">{points(board.unassigned.effort)} unassigned</p>
              </div>
              <ul className="divide-y divide-line rounded-lg bg-surface shadow-card">
                {board.unassigned.rows.map((row) => (
                  <ChoreRow key={row.chore.id} {...rowProps(row)} />
                ))}
              </ul>
            </section>
          )}
        </section>
      </div>

      {/* Phone: Add chore sits at the bottom, within thumb reach. */}
      <button
        type="button"
        aria-label="Add chore"
        className="fixed right-4 bottom-[max(20px,env(safe-area-inset-bottom))] z-20 inline-flex h-13 w-16 items-center justify-center rounded-lg bg-primary text-white shadow-toast md:hidden"
        onClick={(e) => open({ kind: "add" }, e.currentTarget)}
        disabled={!actingMemberId || archived}
      >
        <Icon name="plus" />
      </button>

      {actingMemberId && dialog?.kind === "add" && (
        <ChoreForm
          mode="add"
          defaultDueDate={week === thisWeek ? today : week}
          today={today}
          chores={data.chores}
          members={members}
          actingMemberId={actingMemberId}
          onClose={close}
          onFailed={failed}
          onSaved={(saved) => afterChoreSaved(saved, true)}
        />
      )}
      {actingMemberId && dialog?.kind === "edit" && dialogChore && (
        <ChoreForm
          key={dialogChore.id}
          mode="edit"
          chore={dialogChore}
          inPendingRequest={inPending(dialogChore.id)}
          defaultDueDate={dialogChore.dueDate}
          today={today}
          chores={data.chores}
          members={members}
          actingMemberId={actingMemberId}
          onClose={close}
          onFailed={failed}
          onSaved={(saved) => afterChoreSaved(saved, false)}
          requestSwapEntry={
            renderSwapEntry && !dialogChore.done && !inPending(dialogChore.id)
              ? renderSwapEntry(dialogChore)
              : undefined
          }
        />
      )}
      {actingMemberId && dialog?.kind === "assign" && dialogChore && (
        <AssignForm
          chore={dialogChore}
          today={today}
          chores={data.chores}
          members={members}
          actingMemberId={actingMemberId}
          onClose={close}
          onFailed={failed}
          onSaved={async (name) => {
            await refetch();
            close();
            showToast({ text: `${dialogChore.name} assigned to ${name}.` });
          }}
        />
      )}
      <AlertDialog
        open={dialog?.kind === "delete" && Boolean(dialogChore)}
        title="Delete this chore?"
        cancelLabel="Keep chore"
        confirmLabel={busyChore ? "Deleting…" : "Delete chore"}
        busy={Boolean(busyChore)}
        onCancel={close}
        onConfirm={() => dialogChore && void deleteChore(dialogChore)}
      >
        {dialogChore && (
          <>
            <p>
              {dialogChore.name} ({members.find((m) => m.id === dialogChore.assigneeId)?.displayName ?? "Unassigned"},{" "}
              {shortDate(dialogChore.dueDate)}, {points(dialogChore.effort)}) will be removed from the board and from
              the weekly totals.
            </p>
            {inPending(dialogChore.id) && (
              <p className="mt-3 flex gap-2.5 rounded-md bg-warn-tint px-4 py-3 text-sm font-semibold text-warn">
                <Icon name="clock" className="mt-px" />
                It&apos;s in a pending swap request, which will be cancelled.
              </p>
            )}
          </>
        )}
      </AlertDialog>
      <AlertDialog
        open={dialog?.kind === "confirm-complete" && Boolean(dialogChore)}
        title="Mark this chore complete?"
        cancelLabel="Not yet"
        confirmLabel="Mark complete and cancel request"
        onCancel={close}
        onConfirm={() => {
          if (!dialogChore) return;
          close();
          void setDone(dialogChore, true);
        }}
      >
        <p>
          {dialogChore?.name} is in a pending swap request. Completed chores can&apos;t be swapped, so marking it
          complete will cancel the request.
        </p>
      </AlertDialog>
    </BoardMain>
  );
}

function BoardMain({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="mx-auto w-full max-w-page flex-1 px-4 pt-[18px] pb-28 md:px-8 md:pt-8 md:pb-12">
      {children}
    </main>
  );
}

function EmptyCard({ title, text, action }: { title: string; text: string; action: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg bg-surface px-6 py-10 text-center shadow-card">
      <h2 className="text-xl font-bold [overflow-wrap:anywhere]">{title}</h2>
      <p className="text-muted">{text}</p>
      <div className="mt-2">{action}</div>
    </div>
  );
}
