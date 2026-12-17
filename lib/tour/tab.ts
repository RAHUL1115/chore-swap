/**
 * Telling a duplicated browser tab apart. A tab's id lives in its
 * sessionStorage, which a duplicated tab copies, so both would own the tour.
 * Each page load says hello on a channel all tabs share; a live tab with the
 * same id answers, and the load that hears an answer is the duplicate: it
 * takes a new id. `load` is unique per page load; `tab` is the stored id.
 */
export interface TabSelf {
  tab: string;
  load: string;
}

export type TabMessage = { kind: "hello"; tab: string; from: string } | { kind: "mine"; tab: string; to: string };

/** What a page load sends when it starts. */
export function tabHello(self: TabSelf): TabMessage {
  return { kind: "hello", tab: self.tab, from: self.load };
}

/** A live tab's answer to a message: "mine" when another load says hello with this tab's id. */
export function tabReply(message: unknown, self: TabSelf): TabMessage | null {
  const m = message as Partial<{ kind: string; tab: string; from: string }> | null;
  if (!m || m.kind !== "hello" || m.tab !== self.tab || typeof m.from !== "string" || m.from === self.load) return null;
  return { kind: "mine", tab: self.tab, to: m.from };
}

/** Whether a message tells this page load that another tab already has its id. */
export function takesNewId(message: unknown, self: TabSelf): boolean {
  const m = message as Partial<{ kind: string; tab: string; to: string }> | null;
  return !!m && typeof m === "object" && m.kind === "mine" && m.tab === self.tab && m.to === self.load;
}
