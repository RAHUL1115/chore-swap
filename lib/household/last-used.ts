/**
 * The Household each Account used last in this browser, so sign-in can land
 * there (spec 2, story 9). It lives in localStorage, keyed by Account, so
 * two people sharing a browser each get their own.
 */

/** The part of `Storage` this needs; `window.localStorage` fits. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const key = (accountId: string) => `chore-swap:last-household:${accountId}`;
const HOUSEHOLD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function rememberHousehold(store: KeyValueStore, accountId: string, householdId: string): void {
  try {
    store.setItem(key(accountId), householdId);
  } catch {
    // storage blocked: sign-in lands on the Demo household instead
  }
}

/** The Household id remembered for this Account, or null if none (or storage is blocked or tampered with). */
export function lastHousehold(store: KeyValueStore, accountId: string): string | null {
  let value: string | null;
  try {
    value = store.getItem(key(accountId));
  } catch {
    return null;
  }
  return value && HOUSEHOLD_ID.test(value) ? value : null;
}

/** This browser's localStorage, read only when used (just touching `window.localStorage` can throw when storage is blocked). */
export const browserStore: KeyValueStore = {
  getItem: (k) => window.localStorage.getItem(k),
  setItem: (k, v) => window.localStorage.setItem(k, v),
};
