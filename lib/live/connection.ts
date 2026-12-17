/**
 * The live-updates connection as a small state machine (spec story 73).
 *
 * - `connecting`: first subscribe; nothing to say yet.
 * - `live`: the channel is up and the last re-fetch succeeded.
 * - `lost`: the channel dropped, the browser went offline or a re-fetch
 *   failed. The screen may be out of date; offer Retry.
 * - `checking`: Retry (or reconnecting) is under way. Nothing is claimed until
 *   data has been re-fetched over a working channel.
 */
export interface Connection {
  status: "connecting" | "live" | "lost" | "checking";
  channelUp: boolean;
}

export type ConnectionEvent =
  | { type: "subscribed" }
  | { type: "disconnected" }
  | { type: "offline" }
  | { type: "online" }
  | { type: "retry" }
  | { type: "refetched"; ok: boolean };

export const initialConnection: Connection = { status: "connecting", channelUp: false };

export function nextConnection(state: Connection, event: ConnectionEvent): Connection {
  switch (event.type) {
    case "subscribed":
      return { channelUp: true, status: state.status === "lost" ? "checking" : state.status };
    case "disconnected":
    case "offline":
      return { channelUp: false, status: "lost" };
    case "online":
    case "retry":
      return state.status === "lost" ? { ...state, status: "checking" } : state;
    case "refetched":
      if (!event.ok) return { ...state, status: "lost" };
      return state.channelUp ? { ...state, status: "live" } : state;
  }
}

export interface ConnectionNotice {
  kind: "lost" | "checking";
  canRetry: boolean;
}

/** What to tell the person, if anything. */
export function connectionNotice(state: Connection): ConnectionNotice | null {
  if (state.status === "lost") return { kind: "lost", canRetry: true };
  if (state.status === "checking") return { kind: "checking", canRetry: false };
  return null;
}

const MAX_RECONNECT_DELAY_MS = 30_000;

/** How long to wait before subscribing again after the `failures`th failed attempt in a row. */
export function reconnectDelay(failures: number): number {
  return Math.min(1000 * 2 ** failures, MAX_RECONNECT_DELAY_MS);
}
