"use client";

import { createContext, use, useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { localToday } from "@/lib/household/today";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { useToast } from "@/components/ui/toast";
import { useActingMember } from "./acting-member";

interface DemoReset {
  /** Ask "Reset demo data?" and reset if confirmed. Focus goes back to `returnFocusTo` if it's cancelled. */
  ask: (returnFocusTo: HTMLElement | null) => void;
}

const DemoResetContext = createContext<DemoReset | null>(null);

/** Reset demo with its confirmation, shared by the Viewing as menu and the guided tour. */
export function DemoResetProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const { household, refetchAll } = useActingMember();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);

  const ask = useCallback((from: HTMLElement | null) => {
    returnFocus.current = from;
    setConfirming(true);
  }, []);

  async function reset() {
    setResetting(true);
    const { error } = await createClient().rpc("reset_demo", { p_household: household.id, p_today: localToday() });
    setResetting(false);
    setConfirming(false);
    if (error) {
      toast.show({
        tone: "error",
        text:
          error.message === "invalid_today"
            ? "Couldn't reset the demo: check your device's date and time."
            : "Couldn't reset the demo. Nothing changed, so please try again.",
      });
      return;
    }
    refetchAll();
    router.refresh();
    toast.show({ text: "Demo restored to its starting point." });
  }

  const value = useMemo(() => ({ ask }), [ask]);
  return (
    <DemoResetContext value={value}>
      {children}
      {household.isDemo && (
        <AlertDialog
          open={confirming}
          title="Reset demo data?"
          cancelLabel="Keep my changes"
          confirmLabel={resetting ? "Resetting…" : "Reset demo"}
          busy={resetting}
          onCancel={() => {
            setConfirming(false);
            const target = returnFocus.current;
            requestAnimationFrame(() => target?.isConnected && target.focus());
          }}
          onConfirm={reset}
        >
          <p>
            This will restore the original chores, requests, weekly schedule, expenses and activity. Your changes to
            the demo, and its activity log, will be removed.
          </p>
        </AlertDialog>
      )}
    </DemoResetContext>
  );
}

export function useDemoReset(): DemoReset {
  const value = use(DemoResetContext);
  if (!value) throw new Error("useDemoReset must be used inside DemoResetProvider");
  return value;
}
