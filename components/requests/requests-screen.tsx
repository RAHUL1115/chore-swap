"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useActingMember } from "@/components/household/acting-member";
import { FormAlert } from "@/components/ui/field";
import { button } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import {
  acceptOutcome,
  groupRequests,
  initialTab,
  needsReplyLabel,
  swapActionError,
  type ChangedRow,
  type MemberNames,
  type RequestTab,
  type SwapRequestView,
  type SwapTotals,
} from "@/lib/requests";
import { requestHook, TOUR_HOOK } from "@/lib/tour";
import { RequestCard } from "./request-card";
import { useRequests } from "./requests-provider";
import { SwapAccepted } from "./swap-accepted";

const TABS: { tab: RequestTab; label: string; empty: string }[] = [
  { tab: "incoming", label: "Incoming", empty: "Nothing needs your reply right now." },
  { tab: "sent", label: "Sent", empty: "You have no requests waiting for a reply." },
  { tab: "betweenOthers", label: "Between others", empty: "No pending requests between other members." },
  { tab: "past", label: "Past", empty: "Finished requests will show up here." },
];

function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}
const readHash = () => window.location.hash;

export type CardAction = "accept" | "decline" | "cancel";

/** Requests (Swap and Cover): Incoming, Sent, Between others and Past, with accept, decline and cancel. */
export function RequestsScreen() {
  const { household, members, member } = useActingMember();
  const { status, data, needsReply, refetchRequests } = useRequests();
  const me = member?.id ?? null;
  const names: MemberNames = useMemo(() => Object.fromEntries(members.map((m) => [m.id, m.displayName])), [members]);
  const boardHref = `/h/${household.id}`;

  const hash = useSyncExternalStore(subscribeHash, readHash, () => "");
  const [chosen, setChosen] = useState<{ memberId: string | null; hash: string; tab: RequestTab } | null>(null);
  const [busy, setBusy] = useState<{ id: string; action: CardAction } | null>(null);
  const [refusals, setRefusals] = useState<Record<string, { message: string; rows: ChangedRow[] }>>({});
  const [accepted, setAccepted] = useState<{ request: SwapRequestView; totals: SwapTotals } | null>(null);
  const { show: showToast } = useToast();
  const heading = useRef<HTMLHeadingElement>(null);
  const focusedHash = useRef<string | null>(null);

  const groups = useMemo(() => groupRequests(data?.requests ?? [], me), [data, me]);
  const targetId = hash.startsWith("#request-") ? hash.slice("#request-".length) : null;
  const targetTab = targetId ? TABS.find(({ tab }) => groups[tab].some((r) => r.id === targetId))?.tab : undefined;
  const tab =
    chosen && chosen.memberId === me && chosen.hash === hash ? chosen.tab : (targetTab ?? initialTab(groups));
  const pickTab = (next: RequestTab) => setChosen({ memberId: me, hash, tab: next });

  // A board badge links here with #request-<id>: bring that card into view once it's loaded.
  useEffect(() => {
    if (!targetId || !targetTab || focusedHash.current === hash) return;
    const card = document.getElementById(`request-${targetId}`);
    if (!card) return;
    focusedHash.current = hash;
    card.scrollIntoView({ block: "center" });
    card.focus({ preventScroll: true });
  }, [hash, targetId, targetTab, tab]);

  const focusAfter = (from: HTMLElement | null) =>
    requestAnimationFrame(() => {
      if (from?.isConnected) from.focus();
      else heading.current?.focus();
    });

  async function act(request: SwapRequestView, action: CardAction, from: HTMLElement | null) {
    if (!me || busy) return;
    pickTab(tab); // stay on this tab while the lists change
    setBusy({ id: request.id, action });
    setRefusals((r) => {
      const rest = { ...r };
      delete rest[request.id];
      return rest;
    });
    const supabase = createClient();
    const args = { p_actor: me, p_request: request.id };
    const cover = request.kind === "cover";

    if (action === "accept") {
      const { data: result, error } = await supabase.rpc(cover ? "accept_cover" : "accept_swap", args);
      await refetchRequests();
      setBusy(null);
      if (error) {
        showToast({ tone: "error", text: swapActionError(error) });
        return focusAfter(from);
      }
      const outcome = acceptOutcome(result, request, names);
      if (outcome.kind === "accepted") {
        setAccepted({ request, totals: outcome.totals });
        return;
      }
      if (outcome.rows.length) setRefusals((r) => ({ ...r, [request.id]: outcome }));
      else showToast({ tone: "error", text: outcome.message });
      return focusAfter(from);
    }

    const { error } = await supabase.rpc(
      action === "decline" ? (cover ? "decline_cover" : "decline_swap") : cover ? "cancel_cover" : "cancel_swap",
      args,
    );
    const fresh = await refetchRequests();
    setBusy(null);
    focusAfter(from);
    if (error) {
      showToast({ tone: "error", text: swapActionError(error) });
      return;
    }
    const now = fresh?.find((r) => r.id === request.id);
    const mine = now?.resolvedBy === me;
    if (action === "decline" && now?.status === "declined" && mine) {
      showToast({
        text: cover
          ? `Declined. ${names[request.senderId] ?? "They"} keeps ${request.offered.name}.`
          : "Declined. Everyone keeps their own chores.",
      });
    } else if (action === "cancel" && now?.status === "cancelled" && now.cancelReason === "sender_cancelled" && mine) {
      showToast({ text: "Request cancelled. Nothing changed on the board." });
    } else if (now && now.status !== "pending") {
      showToast({ text: `This request was already ${now.status}, so nothing changed. See Past for the outcome.` });
    } else {
      showToast({ tone: "error", text: "We couldn't check whether that went through. Check your connection and try again." });
    }
  }

  const segment = (pressed: boolean) =>
    `inline-flex min-h-11 flex-none items-center justify-center gap-1.5 rounded-seg px-3 whitespace-nowrap text-sm font-semibold transition-[background,box-shadow] duration-(--duration-select) ${
      pressed ? "bg-surface text-ink shadow-seg-on" : "text-muted hover:text-ink"
    }`;

  const sender = accepted ? members.find((m) => m.id === accepted.request.senderId) : undefined;

  return (
    <main id="main" className="mx-auto w-full max-w-narrow flex-1 px-4 pt-[18px] pb-28 md:px-8 md:pt-8 md:pb-12">
      <div className="flex flex-col gap-5">
        <div>
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold md:text-3xl">
            Requests
          </h1>
          {needsReply > 0 && <p className="text-muted">{needsReplyLabel(needsReply)}.</p>}
        </div>

        {!data ? (
          status === "error" ? (
            <div className="flex flex-col items-start gap-4">
              <FormAlert>We couldn&apos;t load requests. Check your connection and try again.</FormAlert>
              <button type="button" className={button.primary} onClick={() => void refetchRequests()}>
                Try again
              </button>
            </div>
          ) : (
            <p role="status" className="py-12 text-center text-muted">
              Loading requests…
            </p>
          )
        ) : data.requests.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-lg bg-surface px-6 py-10 text-center shadow-card">
            <h2 className="text-xl font-bold">No requests yet</h2>
            <p className="text-muted">Propose a swap or ask for cover from a chore on the board.</p>
            <Link href={boardHref} className={`${button.secondary} mt-2`}>
              Back to board
            </Link>
          </div>
        ) : (
          <>
            {status === "error" && (
              <div className="flex flex-wrap items-center gap-3">
                <FormAlert>We couldn&apos;t refresh requests, so they may be out of date.</FormAlert>
                <button type="button" className={button.secondary} onClick={() => void refetchRequests()}>
                  Try again
                </button>
              </div>
            )}
            <div>
              <div role="group" aria-label="Show" className="grid grid-cols-2 rounded-sm bg-subtle p-1 sm:inline-flex">
                {TABS.map(({ tab: t, label }) => (
                  <button
                    key={t}
                    type="button"
                    className={segment(tab === t)}
                    aria-pressed={tab === t}
                    data-tour={t === "incoming" ? TOUR_HOOK.incomingTab : undefined}
                    onClick={() => pickTab(t)}
                  >
                    {label}
                    <span
                      className={`rounded-full px-1.5 text-xs tabular-nums ${
                        t === "incoming" && groups.incoming.length ? "bg-info text-white" : "bg-line text-muted"
                      }`}
                    >
                      {groups[t].length}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <section aria-label={TABS.find((t) => t.tab === tab)?.label} className="flex flex-col gap-4">
              {groups[tab].length === 0 ? (
                <p className="rounded-lg bg-surface px-6 py-8 text-center text-muted shadow-card">
                  {TABS.find((t) => t.tab === tab)?.empty}
                </p>
              ) : (
                groups[tab].map((r) => (
                  <RequestCard
                    key={r.id}
                    request={r}
                    me={me}
                    names={names}
                    members={members}
                    chores={data.chores}
                    highlighted={r.id === targetId}
                    busy={busy?.id === r.id ? busy.action : null}
                    refusal={refusals[r.id] ?? null}
                    tourHook={household.isDemo ? requestHook(r, members) : null}
                    onAction={(action, from) => void act(r, action, from)}
                  />
                ))
              )}
            </section>
          </>
        )}
      </div>

      {accepted && member && sender && (
        <SwapAccepted
          request={accepted.request}
          totals={accepted.totals}
          recipient={member}
          sender={sender}
          boardHref={boardHref}
          onClose={() => {
            setAccepted(null);
            focusAfter(null);
          }}
        />
      )}
    </main>
  );
}
