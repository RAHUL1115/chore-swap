"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useActingMember } from "@/components/household/acting-member";
import { useBoardData } from "@/components/board/use-board-data";
import { Avatar } from "@/components/ui/avatar";
import { FormAlert } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { button } from "@/components/ui/styles";
import { boardWeeks, points, shortDate, toRuleChore, type BoardChore } from "@/lib/board";
import { swapActionError, swapOptions } from "@/lib/requests";
import { INPUT_LIMITS, swapEligibility, swapPreview, weekStart } from "@/lib/rules";
import { SwapCircle, TotalsPreview } from "./totals-preview";

export interface SentSwap {
  requestId: string;
  recipientName: string;
}

/**
 * "Propose a swap": one of the acting Member's unfinished Chores for another
 * Member's, in the week of the Chore it starts from. Loads the Chores fresh,
 * lists only eligible ones, previews both Weekly totals and sends the request.
 * Nothing changes on the board until the other Member accepts.
 */
export function SwapFlow({
  start,
  onClose,
  onSent,
}: {
  start: BoardChore;
  onClose: () => void;
  onSent: (sent: SentSwap) => void;
}) {
  const { household, members, member } = useActingMember();
  const { data, refetch } = useBoardData(household.id, 0);
  const me = member?.id ?? null;
  const startsMine = start.assigneeId === me;

  const [giveId, setGiveId] = useState<string | null>(startsMine ? start.id : null);
  const [receiveId, setReceiveId] = useState<string | null>(startsMine ? null : start.id);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const noteId = useId();
  const noteRef = useRef<HTMLTextAreaElement>(null);
  /** After a pick, move on: to the other side's choices if it's still open, else to the note. */
  const focusNext = (otherList: React.RefObject<HTMLDivElement | null>) =>
    requestAnimationFrame(() => {
      const next = otherList.current?.querySelector<HTMLElement>("button") ?? noteRef.current;
      next?.focus();
    });
  const giveListRef = useRef<HTMLDivElement>(null);
  const receiveListRef = useRef<HTMLDivElement>(null);

  const body = useRef<HTMLDivElement>(null);
  const loaded = Boolean(data);
  // The panel opens before the Chores arrive: once they do, start on the first choice.
  useEffect(() => {
    if (loaded) body.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [loaded]);

  const week = weekStart(start.dueDate);
  const weekWord = useMemo(() => {
    if (!data) return "this week";
    const { thisWeek, nextWeek } = boardWeeks(data.today);
    return week === thisWeek ? "this week" : week === nextWeek ? "next week" : "that week";
  }, [data, week]);

  const options = data && me
    ? swapOptions({ chores: data.chores, week, me, pendingRequests: data.pendingRequests, weekWord })
    : null;
  const give = options?.give.find((c) => c.id === giveId) ?? null;
  const receive = options?.receive.find((c) => c.id === receiveId) ?? null;
  const nameOf = (id: string | null) => members.find((m) => m.id === id);
  const other = receive ? nameOf(receive.assigneeId) : null;
  const nothing = options && (options.giveEmpty || options.receiveEmpty);

  const preview =
    data && give && receive ? swapPreview(data.chores.map(toRuleChore), toRuleChore(give), toRuleChore(receive)) : null;

  async function send() {
    if (!me || !data) return;
    if (!give || !receive) {
      setError("Choose one chore on each side first.");
      return;
    }
    const check = swapEligibility({
      offered: toRuleChore(give),
      requested: toRuleChore(receive),
      senderId: me,
      pendingRequests: data.pendingRequests,
    });
    if (!check.eligible) {
      setError("These two chores can't be swapped. Choose different chores.");
      return;
    }
    if (note.trim().length > INPUT_LIMITS.swapNoteMax) {
      setError(`Keep the note to ${INPUT_LIMITS.swapNoteMax} characters or fewer.`);
      return;
    }
    setBusy(true);
    setError(null);
    const { data: requestId, error: failure } = await createClient().rpc("request_swap", {
      p_actor: me,
      p_offered_chore: give.id,
      p_requested_chore: receive.id,
      p_note: note.trim() || undefined,
    });
    setBusy(false);
    if (failure || !requestId) {
      setError(swapActionError(failure));
      // Show what's really stored, so the pickers only offer what's still eligible.
      void refetch();
      return;
    }
    onSent({ requestId, recipientName: other?.displayName ?? "them" });
  }

  const hint = !give
    ? "Choose one of your chores to give."
    : !receive
      ? "Now choose the chore you'd like instead."
      : `Nothing changes until ${other?.displayName ?? "they"} accept${other ? "s" : ""}.`;

  return (
    <Panel
      open
      title="Propose a swap"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <p className="mr-auto self-center text-sm text-muted max-md:hidden">{options && !nothing ? hint : ""}</p>
          <button type="button" className={button.secondary} onClick={onClose} disabled={busy}>
            {nothing ? "Back to board" : "Cancel"}
          </button>
          <button
            type="button"
            className={`${button.primary} ${give && receive ? "" : "opacity-60"}`}
            aria-disabled={!(give && receive) || busy || undefined}
            disabled={Boolean(nothing) || !options}
            onClick={() => !busy && void send()}
          >
            {busy ? "Sending…" : "Send request"}
          </button>
        </>
      }
    >
      {!options ? (
        <p role="status" className="py-8 text-center text-muted">
          Loading chores…
        </p>
      ) : (
        <div ref={body} className="flex flex-col gap-5">
          {nothing && (
            <div className="rounded-md bg-canvas p-4">
              <p className="font-bold">There&apos;s nothing available to swap right now.</p>
              {options.giveEmpty && <p className="mt-1 text-muted">{options.giveEmpty}</p>}
              {options.receiveEmpty && <p className="mt-1 text-muted">{options.receiveEmpty}</p>}
            </div>
          )}

          <Side
            title="You give"
            changeLabel="Change the chore you give"
            listLabel="Your chores you could give"
            listRef={giveListRef}
            chosen={give}
            options={options.give}
            empty={options.giveEmpty}
            describe={(c) => shortDate(c.dueDate)}
            avatarOf={() => member}
            onPick={(id) => {
              setGiveId(id);
              setError(null);
              focusNext(receiveListRef);
            }}
            onChange={() => {
              setGiveId(null);
              requestAnimationFrame(() => giveListRef.current?.querySelector("button")?.focus());
            }}
          />

          <SwapCircle className="rotate-90" />

          <Side
            title="You receive"
            changeLabel="Change the chore you receive"
            listLabel="Chores you could ask for"
            listRef={receiveListRef}
            chosen={receive}
            options={options.receive}
            empty={options.receiveEmpty}
            describe={(c) => `${nameOf(c.assigneeId)?.displayName ?? "Someone"} · ${shortDate(c.dueDate)}`}
            avatarOf={(c) => nameOf(c.assigneeId) ?? null}
            onPick={(id) => {
              setReceiveId(id);
              setError(null);
              focusNext(giveListRef);
            }}
            onChange={() => {
              setReceiveId(null);
              requestAnimationFrame(() => receiveListRef.current?.querySelector("button")?.focus());
            }}
          />

          <div aria-live="polite">
            {preview && member && other && (
              <section aria-label="Before and after" className="flex flex-col gap-3">
                <div>
                  <h3 className="text-lg font-bold">If {other.displayName} accepts</h3>
                  <p className="text-sm text-muted">
                    Weekly totals include completed and remaining chores. Everyone else stays the same.
                  </p>
                </div>
                <TotalsPreview
                  rows={[
                    { name: `${member.displayName} (you)`, colour: member.colour, ...preview.sender },
                    { name: other.displayName, colour: other.colour, ...preview.recipient },
                  ]}
                />
              </section>
            )}
          </div>

          {!nothing && (
            <div>
              <label htmlFor={noteId} className="mb-2 block text-sm font-semibold">
                Note (optional)
              </label>
              <textarea
                ref={noteRef}
                id={noteId}
                rows={2}
                value={note}
                maxLength={INPUT_LIMITS.swapNoteMax}
                onChange={(e) => setNote(e.target.value)}
                placeholder={`Add a message for ${other?.displayName ?? "them"}…`}
                aria-describedby={`${noteId}-count`}
                className="block w-full rounded-sm border border-line-strong bg-surface px-3.5 py-[11px] text-md placeholder:text-muted"
              />
              <p id={`${noteId}-count`} className="mt-1 text-right text-xs text-muted">
                {note.length}/{INPUT_LIMITS.swapNoteMax}
              </p>
            </div>
          )}

          {error && <FormAlert>{error}</FormAlert>}
          <p className="text-sm text-muted md:hidden">{!nothing ? hint : ""}</p>
        </div>
      )}
    </Panel>
  );
}

function Side({
  title,
  changeLabel,
  listLabel,
  listRef,
  chosen,
  options,
  empty,
  describe,
  avatarOf,
  onPick,
  onChange,
}: {
  title: string;
  changeLabel: string;
  listLabel: string;
  listRef: React.RefObject<HTMLDivElement | null>;
  chosen: BoardChore | null;
  options: BoardChore[];
  empty: string | null;
  describe: (c: BoardChore) => string;
  avatarOf: (c: BoardChore) => { displayName: string; colour: string } | null;
  onPick: (id: string) => void;
  onChange: () => void;
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h3 className="text-lg font-bold">{title}</h3>
        {chosen && options.length > 1 && (
          <button type="button" className={button.ghost} aria-label={changeLabel} onClick={onChange}>
            Change
          </button>
        )}
      </div>
      {chosen ? (
        <OptionContent
          chore={chosen}
          who={avatarOf(chosen)}
          sub={describe(chosen)}
          className="bg-primary-tint inset-shadow-ring-selected"
        />
      ) : empty ? (
        <p className="rounded-md bg-canvas p-4 text-muted">{empty}</p>
      ) : (
        <div ref={listRef} role="group" aria-label={listLabel} className="flex flex-col gap-2">
          {options.map((c, i) => {
            return (
              <button
                key={c.id}
                type="button"
                data-autofocus={i === 0 ? true : undefined}
                onClick={() => onPick(c.id)}
                className="block w-full rounded-md text-left"
              >
                <OptionContent chore={c} who={avatarOf(c)} sub={describe(c)} className="bg-surface inset-shadow-ring-subtle hover:bg-subtle" />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function OptionContent({
  chore,
  who,
  sub,
  className,
}: {
  chore: BoardChore;
  who: { displayName: string; colour: string } | null;
  sub: string;
  className: string;
}) {
  return (
    <span className={`flex min-h-15 items-center gap-3 rounded-md px-3.5 py-2.5 ${className}`}>
      {who && <Avatar name={who.displayName} colour={who.colour} />}
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{chore.name}</span>
        <span className="block text-sm text-muted">{sub}</span>
      </span>
      <span className="rounded-full bg-surface px-2 text-pill font-semibold inset-shadow-ring-subtle">{points(chore.effort)}</span>
    </span>
  );
}
