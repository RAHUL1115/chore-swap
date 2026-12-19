"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useActingMember } from "@/components/household/acting-member";
import { useBoardData } from "@/components/board/use-board-data";
import { Avatar } from "@/components/ui/avatar";
import { FormAlert } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { button } from "@/components/ui/styles";
import { points, toRuleChore, type BoardChore } from "@/lib/board";
import { coverActionError } from "@/lib/requests";
import { coverEligibility, coverPreview, coverRecipients, INPUT_LIMITS, weeklyTotals } from "@/lib/rules";
import { ChoreTile, TotalsPreview } from "./totals-preview";

export interface SentCover {
  requestId: string;
  recipientName: string;
}

/** The Household's current Members' ids, in join order (Former Members can't be asked). */
async function loadActiveMemberIds(householdId: string): Promise<string[]> {
  const { data, error } = await createClient()
    .from("members")
    .select("id")
    .eq("household_id", householdId)
    .is("left_at", null)
    .order("created_at")
    .order("colour");
  if (error) throw error;
  return data.map((m) => m.id);
}

/**
 * "Ask for cover": the acting Member asks one other active Member to take over
 * one of their unfinished Chores, with nothing in return. Loads the Chores
 * fresh, previews both Weekly totals and sends the request. Nothing changes on
 * the board until the other Member accepts.
 */
export function CoverFlow({
  chore: start,
  onClose,
  onSent,
}: {
  chore: BoardChore;
  onClose: () => void;
  onSent: (sent: SentCover) => void;
}) {
  const { household, members, member } = useActingMember();
  const { data, refetch } = useBoardData(household.id, 0);
  const [activeIds, setActiveIds] = useState<string[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const me = member?.id ?? null;

  const [recipientId, setRecipientId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const noteId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    loadActiveMemberIds(household.id).then(
      (ids) => live && setActiveIds(ids),
      () => live && setLoadFailed(true),
    );
    return () => {
      live = false;
    };
  }, [household.id]);

  const loaded = Boolean(data && activeIds);
  useEffect(() => {
    if (loaded) listRef.current?.querySelector<HTMLElement>("button")?.focus();
  }, [loaded]);

  // The Chore as stored now (it may have changed since the board was drawn).
  const chore = data?.chores.find((c) => c.id === start.id) ?? null;
  const ruleChores = data ? data.chores.map(toRuleChore) : [];
  const candidates =
    activeIds && me
      ? coverRecipients(activeIds, me)
          .map((id) => members.find((m) => m.id === id))
          .filter((m) => m !== undefined)
      : [];
  const totals = data ? weeklyTotals(ruleChores, candidates.map((m) => ({ id: m.id, name: m.displayName })), start.dueDate) : null;
  const recipient = candidates.find((m) => m.id === recipientId) ?? null;
  const check =
    data && chore && me && activeIds
      ? coverEligibility({
          chore: toRuleChore(chore),
          senderId: me,
          recipientId: recipientId ?? "",
          activeMemberIds: activeIds,
          pendingRequests: data.pendingRequests,
        })
      : null;
  // Problems with the Chore itself (the recipient isn't chosen yet).
  const choreProblem = !data
    ? null
    : !chore
      ? "This chore has been deleted."
      : check?.reasons.includes("chore-done")
        ? "This chore is already completed, so it doesn't need cover."
        : check?.reasons.includes("sender-not-assignee")
          ? "Only the person doing this chore can ask for cover."
          : check?.reasons.includes("chore-in-pending-request")
            ? "This chore is already in a pending request. Wait for it to be answered first."
            : null;
  const preview = data && chore?.assigneeId && recipient ? coverPreview(ruleChores, toRuleChore(chore), recipient.id) : null;

  async function send() {
    if (!me || !check) return;
    if (!recipient) {
      setError("Choose who you'd like to ask first.");
      return;
    }
    if (!check.eligible) {
      setError(choreProblem ?? "You can't ask them for cover. Choose someone else.");
      return;
    }
    if (note.trim().length > INPUT_LIMITS.swapNoteMax) {
      setError(`Keep the note to ${INPUT_LIMITS.swapNoteMax} characters or fewer.`);
      return;
    }
    setBusy(true);
    setError(null);
    const { data: requestId, error: failure } = await createClient().rpc("request_cover", {
      p_actor: me,
      p_chore: start.id,
      p_recipient: recipient.id,
      p_note: note.trim() || undefined,
    });
    setBusy(false);
    if (failure || !requestId) {
      setError(coverActionError(failure));
      void refetch();
      return;
    }
    onSent({ requestId, recipientName: recipient.displayName });
  }

  const ready = Boolean(data && activeIds);
  const blocked = Boolean(choreProblem) || (ready && candidates.length === 0);

  return (
    <Panel
      open
      title="Ask for cover"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <p className="mr-auto self-center text-sm text-muted max-md:hidden">
            {recipient ? `Nothing changes until ${recipient.displayName} accepts.` : ""}
          </p>
          <button type="button" className={button.secondary} onClick={onClose} disabled={busy}>
            {blocked ? "Back to board" : "Cancel"}
          </button>
          <button
            type="button"
            className={`${button.primary} ${recipient ? "" : "opacity-60"}`}
            aria-disabled={!recipient || busy || undefined}
            disabled={blocked || !ready}
            onClick={() => !busy && void send()}
          >
            {busy ? "Sending…" : "Send request"}
          </button>
        </>
      }
    >
      {loadFailed ? (
        <FormAlert>We couldn&apos;t load your Household. Check your connection and try again.</FormAlert>
      ) : !ready ? (
        <p role="status" className="py-8 text-center text-muted">
          Loading…
        </p>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex">
            <ChoreTile label="You'd like someone to take on" chore={chore ?? start} sub="Nothing in return" />
          </div>

          {choreProblem ? (
            <p className="rounded-md bg-canvas p-4 font-semibold">{choreProblem}</p>
          ) : candidates.length === 0 ? (
            <p className="rounded-md bg-canvas p-4 text-muted">There&apos;s nobody else in this Household to ask yet.</p>
          ) : (
            <section className="flex flex-col gap-2.5">
              <h3 className="text-lg font-bold">Who would you like to ask?</h3>
              <div ref={listRef} role="group" aria-label="Who to ask" className="flex flex-col gap-2">
                {candidates.map((m) => {
                  const chosen = m.id === recipientId;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={chosen}
                      onClick={() => {
                        setRecipientId(m.id);
                        setError(null);
                      }}
                      className={`flex min-h-15 w-full items-center gap-3 rounded-md px-3.5 py-2.5 text-left ${
                        chosen ? "bg-primary-tint inset-shadow-ring-selected" : "bg-surface inset-shadow-ring-subtle hover:bg-subtle"
                      }`}
                    >
                      <Avatar name={m.displayName} colour={m.colour} />
                      <span className="min-w-0 flex-1 font-semibold">{m.displayName}</span>
                      <span className="text-sm text-muted tabular-nums">
                        {points(totals?.byMember[m.id]?.total ?? 0)} that week
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <div aria-live="polite">
            {preview && member && recipient && (
              <section aria-label="Before and after" className="flex flex-col gap-3">
                <div>
                  <h3 className="text-lg font-bold">If {recipient.displayName} accepts</h3>
                  <p className="text-sm text-muted">
                    Weekly totals include completed and remaining chores. Everyone else stays the same.
                  </p>
                </div>
                <TotalsPreview
                  rows={[
                    { name: `${member.displayName} (you)`, colour: member.colour, ...preview.sender },
                    { name: recipient.displayName, colour: recipient.colour, ...preview.recipient },
                  ]}
                />
              </section>
            )}
          </div>

          {!blocked && (
            <div>
              <label htmlFor={noteId} className="mb-2 block text-sm font-semibold">
                Note (optional)
              </label>
              <textarea
                id={noteId}
                rows={2}
                value={note}
                maxLength={INPUT_LIMITS.swapNoteMax}
                onChange={(e) => setNote(e.target.value)}
                placeholder={`Add a message for ${recipient?.displayName ?? "them"}…`}
                aria-describedby={`${noteId}-count`}
                className="block w-full rounded-sm border border-line-strong bg-surface px-3.5 py-[11px] text-md placeholder:text-muted"
              />
              <p id={`${noteId}-count`} className="mt-1 text-right text-xs text-muted">
                {note.length}/{INPUT_LIMITS.swapNoteMax}
              </p>
            </div>
          )}

          {error && <FormAlert>{error}</FormAlert>}
        </div>
      )}
    </Panel>
  );
}
