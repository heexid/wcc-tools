"use client";

// Payment instructions across tabs (PAYMENT-INSTRUCTIONS-PLAN B6). The booking form's "Add payment instruction" opens
// /payment-instructions?new=1 in a new tab; when the instruction is created there, the form's tab reloads its list and
// selects it. Any other change (edit, On / Off) only reloads. A tab coming back into view reloads too, for browsers
// without BroadcastChannel and for changes made on another device.
import { useEffect, useRef } from "react";

const CHANNEL = "cir:payment-instructions";
export type PaymentSyncMessage = { type: "created"; id: string } | { type: "changed" };

export function announcePaymentInstructions(msg: PaymentSyncMessage) {
  try {
    const c = new BroadcastChannel(CHANNEL);
    c.postMessage(msg);
    c.close();
  } catch {}
}

/** Calls `onMessage` for another tab's change, and with {type:"changed"} when this tab becomes visible again. */
export function usePaymentInstructionsSync(onMessage: (msg: PaymentSyncMessage) => void, enabled = true) {
  const latest = useRef(onMessage);
  useEffect(() => {
    latest.current = onMessage;
  });
  useEffect(() => {
    if (!enabled) return;
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = (e: MessageEvent<PaymentSyncMessage>) => latest.current(e.data);
    } catch {}
    const onVisible = () => document.visibilityState === "visible" && latest.current({ type: "changed" });
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      channel?.close();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);
}
