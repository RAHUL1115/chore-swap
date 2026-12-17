"use client";

import { createContext, use, useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useActingMember } from "@/components/household/acting-member";
import { useRequests } from "@/components/requests/requests-provider";
import { useToast } from "@/components/ui/toast";
import {
  back,
  claimTour,
  finish,
  next,
  parseTourRecord,
  progress,
  releaseTour,
  replay as replayState,
  runsHere,
  serializeTourRecord,
  setTourState,
  skip,
  start,
  tabHello,
  tabReply,
  takesNewId,
  tourFacts,
  tourSteps,
  type TourNeeds,
  type TourPage,
  type TabSelf,
  type TourRecord,
} from "@/lib/tour";
import { HOUSEHOLDS_PATH, householdPath } from "@/lib/auth/routes";
import type { DemoSlot } from "@/lib/household/acting-member";
import { GuidedTour } from "./guided-tour";

interface TourApi {
  /** "Take the tour": start again from the welcome step, in this tab. */
  replay: () => void;
}

const TourContext = createContext<TourApi | null>(null);

/** The guided tour's controls, or null outside a Demo household (there's no tour there). */
export function useTour(): TourApi | null {
  return use(TourContext);
}

// The tour's state is per Account in localStorage, so every tab sees it; the
// tab id is per tab in sessionStorage, so a reload keeps ownership. The
// storage event tells other tabs; a same-tab event tells this one.
const CHANGE_EVENT = "chore-swap:tour";
const TAB_KEY = "chore-swap:tab-id";
const storageKey = (accountId: string) => `chore-swap:tour:${accountId}`;
const memory = new Map<string, string>(); // if storage is blocked, the tour lasts until reload

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key: string, record: TourRecord) {
  const value = serializeTourRecord(record);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    memory.set(key, value);
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

// A duplicated tab copies sessionStorage, tab id included. Before this tab
// uses its id it asks the other tabs (lib/tour/tab.ts); if a live tab already
// has it, this one takes a new id. Until then the tab id is null and the tour
// stays hidden here.
const TAB_CHANNEL = "chore-swap:tabs";
const TAB_CHECK_MS = 250;
let confirmedTab: string | null = null;
let tabCheckStarted = false;
const tabListeners = new Set<() => void>();

function storedTabId(fresh: boolean): string {
  let id: string | null = null;
  try {
    id = fresh ? null : window.sessionStorage.getItem(TAB_KEY);
    if (!id) {
      id = crypto.randomUUID();
      window.sessionStorage.setItem(TAB_KEY, id);
    }
  } catch {
    id ??= crypto.randomUUID();
  }
  return id;
}

function startTabCheck() {
  if (tabCheckStarted) return;
  tabCheckStarted = true;
  const self: TabSelf = { tab: storedTabId(false), load: crypto.randomUUID() };
  const confirm = () => {
    if (confirmedTab === self.tab) return;
    confirmedTab = self.tab;
    for (const listener of tabListeners) listener();
  };
  if (typeof BroadcastChannel === "undefined") return confirm();
  const channel = new BroadcastChannel(TAB_CHANNEL);
  channel.onmessage = (event) => {
    const reply = tabReply(event.data, self);
    if (reply) channel.postMessage(reply);
    else if (takesNewId(event.data, self)) {
      self.tab = storedTabId(true);
      if (confirmedTab !== null) confirm();
    }
  };
  channel.postMessage(tabHello(self));
  window.setTimeout(confirm, TAB_CHECK_MS);
}

function subscribeTab(onChange: () => void) {
  tabListeners.add(onChange);
  startTabCheck();
  return () => {
    tabListeners.delete(onChange);
  };
}
const currentTab = () => confirmedTab;

/** Runs the guided tour in a Demo household. Anywhere else it just renders its children. */
export function TourProvider({ children }: { children: ReactNode }) {
  const { household } = useActingMember();
  return household.isDemo ? <DemoTour>{children}</DemoTour> : children;
}

function DemoTour({ children }: { children: ReactNode }) {
  const { household, accountId, members, member, setMemberId } = useActingMember();
  const { data } = useRequests();
  const pathname = usePathname();
  const router = useRouter();
  const { show: showToast } = useToast();
  const key = storageKey(accountId);

  const raw = useSyncExternalStore(subscribe, () => read(key), () => null);
  const tab = useSyncExternalStore(subscribeTab, currentTab, () => null);
  const record = useMemo(() => parseTourRecord(raw), [raw]);
  // Bumped on every replay, so the tour's own notices start fresh.
  const [run, setRun] = useState(0);

  const facts = useMemo(
    () =>
      data
        ? tourFacts({ pathname, householdId: household.id, members, actingId: member?.id ?? null, requests: data.requests })
        : null,
    [data, pathname, household.id, members, member],
  );
  const here = tab !== null && runsHere(record, tab);
  const shown = here && facts ? progress(record.state, facts) : null;

  const names = useMemo(() => {
    const bySlot = { you: "you", dev: "Dev", priya: "Priya", sam: "Sam" } as Record<DemoSlot, string>;
    for (const m of members) if (m.demoSlot) bySlot[m.demoSlot] = m.displayName;
    return bySlot;
  }, [members]);
  const steps = useMemo(() => tourSteps(names.you), [names.you]);

  // First visit to the Demo household: start the tour, in this tab.
  useEffect(() => {
    if (!tab || !facts) return;
    const current = parseTourRecord(read(key));
    if (current.state.status === "not-started") write(key, setTourState(start(current.state), tab));
  }, [tab, facts, key]);

  // Keep what progress worked out (it only ever moves forward).
  useEffect(() => {
    if (!tab || !shown || shown.state === record.state) return;
    write(key, setTourState(shown.state, tab));
  }, [tab, shown, record.state, key]);

  // A tour whose tab closed is picked up by the next tab the person uses; the
  // owner lets go when it closes or reloads (and takes it back on load).
  useEffect(() => {
    if (!tab) return;
    const claim = () => {
      const current = parseTourRecord(read(key));
      const claimed = claimTour(current, tab);
      if (claimed !== current) write(key, claimed);
    };
    const onVisible = () => document.visibilityState === "visible" && claim();
    const release = () => {
      const current = parseTourRecord(read(key));
      const released = releaseTour(current, tab);
      if (released !== current) write(key, released);
    };
    claim();
    window.addEventListener("focus", claim);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", release);
    return () => {
      window.removeEventListener("focus", claim);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", release);
    };
  }, [tab, key]);

  const boardHref = householdPath(household.id);
  const pathFor = useCallback(
    (page: TourPage) => (page === "board" ? boardHref : page === "households" ? HOUSEHOLDS_PATH : `${boardHref}/${page}`),
    [boardHref],
  );
  const memberIn = useCallback((slot: DemoSlot) => members.find((m) => m.demoSlot === slot), [members]);

  const replay = useCallback(() => {
    if (!tab) return;
    write(key, setTourState(replayState(), tab));
    setRun((r) => r + 1);
    if (pathname.replace(/\/$/, "") !== boardHref) router.push(boardHref);
  }, [tab, key, pathname, boardHref, router]);

  const api = useMemo(() => ({ replay }), [replay]);

  const store = (state: TourRecord["state"]) => tab && write(key, setTourState(state, tab));
  const replayHint = "Take it again any time from the Viewing as menu.";

  return (
    <TourContext value={api}>
      {children}
      {shown && facts && (
        <GuidedTour
          key={run}
          shown={shown}
          step={steps[shown.number - 1]}
          total={steps.length}
          names={names}
          acting={facts.acting}
          onNext={() => store(next(record.state))}
          onBack={() => store(back(record.state, facts))}
          onSkip={() => {
            store(skip(record.state));
            showToast({ text: `Tour skipped. ${replayHint}` });
          }}
          onFinish={(switchBack) => {
            const you = memberIn("you");
            if (switchBack && you) setMemberId(you.id);
            store(finish(record.state));
            showToast({ text: `That's the tour. ${replayHint}` });
          }}
          onShowMe={(needs: TourNeeds) => {
            const who = needs.acting ? memberIn(needs.acting) : undefined;
            if (who) setMemberId(who.id);
            if (needs.page) router.push(pathFor(needs.page));
          }}
        />
      )}
    </TourContext>
  );
}
