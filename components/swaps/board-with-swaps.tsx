"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Board } from "@/components/board/board";
import { useActingMember } from "@/components/household/acting-member";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import type { BoardChore } from "@/lib/board";
import { requestHash, requestsPath } from "@/lib/requests";
import { SwapFlow } from "./swap-flow";

/** The board with the swap flow wired in: Swap buttons, the edit panel's entry, and badges linking to Requests. */
export function BoardWithSwaps() {
  const { household, refetchAll } = useActingMember();
  const router = useRouter();
  const [start, setStart] = useState<BoardChore | null>(null);
  const toast = useToast();
  const returnFocus = useRef<HTMLElement | null>(null);

  const open = useCallback((chore: BoardChore, from: HTMLElement | null) => {
    returnFocus.current = from;
    toast.dismiss();
    setStart(chore);
  }, [toast]);

  function close(sent = false) {
    setStart(null);
    // Once sent, the row shows "Swap pending" instead of its Swap button.
    const target = sent ? null : returnFocus.current;
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus();
      else document.querySelector<HTMLElement>("main h1")?.focus();
    });
  }

  const requestHref = useCallback((id: string) => `${requestsPath(household.id)}${requestHash(id)}`, [household.id]);

  return (
    <>
      <Board
        onRequestSwap={open}
        requestHref={requestHref}
        renderSwapEntry={(chore) => (
          <button type="button" className={button.ghost} onClick={(e) => open(chore, e.currentTarget)}>
            <Icon name="swap" />
            Request a swap
          </button>
        )}
      />
      {start && (
        <SwapFlow
          key={start.id}
          start={start}
          onClose={() => close()}
          onSent={({ requestId, recipientName }) => {
            close(true);
            // The board, its badges and the Requests count all re-fetch.
            refetchAll();
            toast.show({
              text: `Request sent to ${recipientName}. Nothing changes until ${recipientName} accepts.`,
              action: { label: "View", onClick: () => router.push(requestHref(requestId)) },
            });
          }}
        />
      )}
    </>
  );
}
