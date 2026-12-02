"use client";

import { useCallback, useSyncExternalStore } from "react";

// F20 · Show / hide the Booking rail (Figma lane J). The desktop choice is remembered on this device only
// (user decision 2026-12-02). localStorage, not a cookie: with cacheComponents the dashboard renders on the client
// (useSearchParams under Suspense), so there is no server pass that could read a cookie anyway.

const KEY = "cir:booking-rail";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "collapsed";
  } catch {
    return false;
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => e.key === KEY && cb();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

/** [collapsed, setCollapsed] — desktop only; tablet always shows the strip and mobile has no rail. */
export function useRailCollapsed(): [boolean, (collapsed: boolean) => void] {
  const collapsed = useSyncExternalStore(subscribe, read, () => false);
  const set = useCallback((next: boolean) => {
    try {
      if (next) localStorage.setItem(KEY, "collapsed");
      else localStorage.removeItem(KEY);
    } catch {
      // Private mode / storage full: the toggle still works for this visit.
    }
    listeners.forEach((l) => l());
  }, []);
  return [collapsed, set];
}

/** Tooltip / accessible-name copy for the collapsed rail's counts. */
export function upcomingLabel(n: number) {
  return n === 0 ? "No upcoming bookings" : `${n} upcoming ${n === 1 ? "booking" : "bookings"}`;
}
export function attentionLabel(n: number) {
  return n === 0 ? "Nothing needs attention" : `${n} ${n === 1 ? "needs" : "need"} attention`;
}
