"use client";

import { useLayoutEffect, useRef, useState } from "react";

/** Metric card header: is the decorative icon the only thing keeping the label off one line? Then it goes (`true`), so
 *  a slightly narrow card ("Outstanding balance on November" at 1440 with the rail open) keeps a one-line label.
 *  When the label doesn't fit on one line even without the icon, the icon stays and the label wraps instead.
 *  Header children: label (h3 > span), optional ⓘ (inside its tooltip wrapper), spacer, icon (last) — measured. */
export function useIconRoom(deps: unknown[]) {
  const header = useRef<HTMLElement>(null);
  const [drop, setDrop] = useState(false);
  useLayoutEffect(() => {
    const el = header.current;
    if (!el) return;
    let alive = true;
    const measure = () => {
      if (!alive) return;
      const h3 = el.querySelector("h3");
      const label = h3?.firstElementChild as HTMLElement | null;
      if (!h3 || !label) return;
      const prev = h3.style.whiteSpace;
      h3.style.whiteSpace = "nowrap";
      const natural = Math.ceil(label.getBoundingClientRect().width);
      h3.style.whiteSpace = prev;
      const kids = [...el.children];
      const icon = kids[kids.length - 1];
      // Everything else in the row (the ⓘ inside its tooltip wrapper) at its own width, plus the gaps.
      // The spacer (empty, flex-1) only takes leftover room, so it counts as 0.
      const others = kids.filter((k) => k !== h3 && k !== icon && k.childElementCount > 0).reduce((sum, k) => sum + k.getBoundingClientRect().width, 0);
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      const iconW = parseFloat(getComputedStyle(el).getPropertyValue("--spacing-icon-lg")) || 24; // size-icon-lg, also while hidden
      const room = el.clientWidth;
      const withIcon = natural + others + iconW + gap * (kids.length - 1);
      const without = natural + others + gap * (kids.length - 2);
      setDrop(withIcon > room && without <= room);
    };
    measure();
    document.fonts.ready.then(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps -- re-measure when the label changes
  return { header, drop };
}
