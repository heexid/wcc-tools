"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/components/ds/cn";
import { Button } from "@/components/ds/Button";
import { Icon } from "@/components/ds/Icon";
import { InsightCard } from "@/components/ds/Surfaces";
import { PaymentStatusBadge } from "@/components/ds/Badges";
import { Tooltip } from "@/components/ds/Tooltip";
import { Txt } from "@/components/ds/Txt";
import { useFocusTrap } from "@/components/ds/Dialog";
import { useIsBelowDesktop } from "@/components/ds/useBreakpoint";
import { usePresence } from "@/components/ds/usePresence";
import { useScrollLock } from "@/components/ds/useScrollLock";
import type { BookingRow } from "@/lib/data/repo";
import type { Insight } from "@/lib/booking/insights";
import { attentionLabel, upcomingLabel } from "@/lib/booking/rail-state";
import { formatDowUpper, formatIDR, parseISODate } from "@/lib/format";
import { Skeleton } from "@/components/ds/Loading";
import { prefetchBooking } from "@/lib/data/prefetch";

// Figma Bookings 01 → Rail (352, pad section/group, gap inset, left border): Upcoming heading (calendar 20
// text/accent · Heading/Section · "Next 7 days" Caption · ⊟ panel-right 24), up to 4 Upcoming items, "See all in table",
// "Needs attention" (Heading/Subsection) + Insight cards. First use (36): "Nothing scheduled in the next 7 days."
// Upcoming item: surface/subtle, 1px border, radius control, pad control, gap control; date chip 44×52
// (TODAY / weekday Text/Timestamp + day Heading/Section); name Caption Strong · package (· n items) Caption ·
// status row (badge + "Rp X due" Caption Strong, or "Lunas" status/positive).
//
// F20 · show / hide (Figma: DS "Booking rail" State = Expanded | Collapsed | Collapsed hover, "Booking rail tooltip",
// Bookings lane J). Desktop: ⊟ collapses to a 72 strip (⊟ · divider · calendar + count · alert + count); hovering a
// strip icon shows a one-line tooltip on its left; clicking anywhere on the strip expands it. The choice is the
// page's (remembered on this device). Tablet (< 1280): always the strip; clicking it opens the full rail over the
// content from the right (scrim, Esc, outside click or ⊟ close). Mobile: no rail — MobileBookings has a ⊟ button
// that opens RailBody in a bottom sheet.

export const RAIL_LIMIT = 4;

function UpcomingItem({ b, today, onOpen }: { b: BookingRow; today: string; onOpen: (id: string) => void }) {
  const items = b.items.length;
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(b.id)}
        onPointerEnter={() => prefetchBooking(b.id)}
        onFocus={() => prefetchBooking(b.id)}
        className="flex w-full cursor-pointer items-start gap-control rounded-control border border-border-default bg-surface-subtle p-control text-left outline-none transition-[background-color,border-color] duration-(--dur-hover) ease-(--ease-hover) hover:border-border-strong hover:bg-surface-default focus-visible:shadow-focus-ring"
      >
        <span className="flex w-[calc(var(--spacing-32)+var(--spacing-12))] shrink-0 flex-col items-center rounded-control border border-border-default bg-surface-default py-tight">
          <Txt className="text-timestamp text-text-secondary">{b.bookingDate === today ? "TODAY" : formatDowUpper(b.bookingDate)}</Txt>
          <Txt className="text-heading-section text-text-primary">{String(parseISODate(b.bookingDate).day)}</Txt>
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="truncate text-caption-strong text-text-primary">{b.bookingName}</span>
          <span className="flex text-caption text-text-secondary">
            <Txt>{items ? `${b.packageNameSnapshot} · ${items} ${items === 1 ? "item" : "items"}` : b.packageNameSnapshot}</Txt>
          </span>
          <span className="flex items-center gap-tight pt-micro">
            <PaymentStatusBadge status={b.status} />
            <span className="flex-1" />
            {b.status === "paid" ? <Txt className="text-caption-strong text-status-positive">Lunas</Txt> : <Txt className="text-caption-strong text-text-primary">{`${formatIDR(b.remaining)} due`}</Txt>}
          </span>
        </span>
      </button>
    </li>
  );
}

export type RailData = {
  upcoming: BookingRow[];
  insights: Insight[];
  today: string;
  loading?: boolean;
  onOpenBooking: (id: string) => void;
  onNavigate: (href: string) => void;
};

/** Everything under the rail's heading — shared by the desktop rail and the mobile Upcoming sheet. */
export function RailBody({ upcoming, insights, today, loading, onOpenBooking, onNavigate }: RailData) {
  const shown = upcoming.slice(0, RAIL_LIMIT);
  return (
    <>
      {loading ? (
        <ul aria-busy="true" className="flex flex-col gap-compact">
          {Array.from({ length: RAIL_LIMIT }, (_, k) => (
            <li key={k}>
              <Skeleton className="h-[calc(var(--spacing-64)+var(--spacing-24))] w-full rounded-control" />
            </li>
          ))}
        </ul>
      ) : shown.length ? (
        <>
          <ul className="flex flex-col gap-compact">
            {shown.map((b) => (
              <UpcomingItem key={b.id} b={b} today={today} onOpen={onOpenBooking} />
            ))}
          </ul>
          <Button variant="secondary" className="w-full" onClick={() => onNavigate("/bookings?tab=table&range=next-7-days")}>
            See all in table
          </Button>
        </>
      ) : (
        <p className="text-body text-text-tertiary">Nothing scheduled in the next 7 days.</p>
      )}
      {insights.length > 0 && (
        <>
          <h2 className="text-heading-subsection text-text-primary">Needs attention</h2>
          {insights.map((i) => (
            <InsightCard
              key={i.id}
              tone={i.tone}
              title={i.title}
              time={i.time}
              action={
                <Button variant="secondary" onClick={() => onNavigate(i.action.href)}>
                  {i.action.label}
                </Button>
              }
            >
              {i.message}
            </InsightCard>
          ))}
        </>
      )}
    </>
  );
}

/** Count badge — Insights rail "Count": pill, pad 2/6, Text/Micro. Danger = needs attention; neutral = upcoming. */
export function RailCount({ n, tone, className }: { n: number; tone: "danger" | "neutral"; className?: string }) {
  if (n <= 0) return null;
  return (
    <span
      aria-hidden
      className={cn(
        "flex min-w-[calc(var(--spacing-16)+var(--spacing-4))] items-center justify-center rounded-pill px-6 py-2 text-micro",
        tone === "danger" ? "bg-status-danger text-text-on-accent" : "border border-border-default bg-surface-subtle text-text-primary",
        className,
      )}
    >
      {n}
    </span>
  );
}

const railLabel = "Upcoming and insights";

/** The full rail's content: a fixed column, 352 less the rail's 1px left border (it never re-wraps while the edge moves). */
function ExpandedRail({
  id,
  className,
  data,
  toggleRef,
  onToggle,
}: {
  id: string;
  className?: string;
  data: RailData;
  toggleRef?: React.Ref<HTMLButtonElement>;
  onToggle: () => void;
}) {
  return (
    <div className={cn("flex w-[calc(var(--spacing-desktop-rail-width)-1px)] shrink-0 flex-col gap-inset px-group py-section", className)}>
      <div className="flex items-center gap-compact">
        <Icon name="calendar" className="size-icon-md text-text-accent" />
        <h2 className="flex text-heading-section text-text-primary">
          <Txt>Upcoming</Txt>
        </h2>
        <span className="flex-1" />
        <Txt className="text-caption text-text-secondary">Next 7 days</Txt>
        <button
          ref={toggleRef}
          type="button"
          data-sheet-focus
          aria-label="Hide rail"
          aria-expanded="true"
          aria-controls={id}
          onClick={onToggle}
          className="flex size-icon-lg shrink-0 cursor-pointer items-center justify-center rounded-6 text-text-primary outline-none transition-colors duration-(--dur-hover) ease-(--ease-hover) hover:text-text-accent focus-visible:shadow-focus-ring"
        >
          <Icon name="panel-right" className="size-icon-lg" />
        </button>
      </div>
      <RailBody {...data} />
    </div>
  );
}

/** The collapsed strip's content: one button (72 wide) — clicking anywhere on it shows the rail. */
function CollapsedRail({
  id,
  className,
  data,
  stripRef,
  onShow,
}: {
  id: string;
  className?: string;
  data: RailData;
  stripRef?: React.Ref<HTMLButtonElement>;
  onShow: () => void;
}) {
  const up = data.upcoming.length;
  const att = data.insights.length;
  const counts = data.loading ? "" : ` · ${upcomingLabel(up)} · ${attentionLabel(att)}`;
  const item = "flex flex-col items-center gap-6";
  return (
    <button
      ref={stripRef}
      type="button"
      aria-label={`Show rail${counts}`}
      aria-expanded="false"
      aria-controls={id}
      onClick={onShow}
      className={cn(
        "flex w-[calc(var(--spacing-tablet-rail-width)-1px)] shrink-0 cursor-pointer flex-col items-center gap-group px-16 py-section outline-none transition-colors duration-(--dur-hover) ease-(--ease-hover) hover:bg-surface-subtle focus-visible:shadow-focus-ring",
        className,
      )}
    >
      <Icon name="panel-right" className="size-icon-lg text-text-primary" />
      <span aria-hidden className="h-px w-full bg-border-default" />
      <Tooltip side="left" variant="popover" content={upcomingLabel(up)}>
        <span data-rail-count="upcoming" className={item}>
          <Icon name="calendar" className="size-icon-md text-text-primary" />
          {data.loading ? <Skeleton className="h-16 w-20 rounded-pill" /> : <RailCount n={up} tone="neutral" />}
        </span>
      </Tooltip>
      <Tooltip side="left" variant="popover" content={attentionLabel(att)}>
        <span data-rail-count="attention" className={item}>
          <Icon name="triangle-alert" className="size-icon-md text-text-primary" />
          {data.loading ? <Skeleton className="h-16 w-20 rounded-pill" /> : <RailCount n={att} tone="danger" />}
        </span>
      </Tooltip>
    </button>
  );
}

/** Tablet: the full rail over the content, in from the right edge (.motion-sheet). */
function RailOverlay({ open, onClose, data }: { open: boolean; onClose: () => void; data: RailData }) {
  const { mounted, presence } = usePresence(open);
  const panel = useRef<HTMLDivElement>(null);
  const close = useCallback(() => onClose(), [onClose]);
  useFocusTrap(open, panel, close, "[data-sheet-focus]");
  useScrollLock(mounted);
  const id = useId();
  if (!mounted || typeof document === "undefined") return null;
  const go = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => {
    onClose();
    fn(...a);
  };
  return createPortal(
    <div className="fixed inset-0 z-40">
      <div aria-hidden data-state={presence["data-state"]} onClick={close} className="motion-scrim fixed inset-0 bg-surface-scrim opacity-35" />
      <div ref={panel} id={id} role="dialog" aria-modal="true" aria-label={railLabel} {...presence} className="motion-sheet fixed top-0 right-0 bottom-0 flex overflow-y-auto overscroll-contain bg-surface-default shadow-floating">
        <ExpandedRail id={id} data={{ ...data, onOpenBooking: go(data.onOpenBooking), onNavigate: go(data.onNavigate) }} onToggle={close} className="min-h-full w-(--spacing-desktop-rail-width)" />
      </div>
    </div>,
    document.body,
  );
}

const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function UpcomingRail({
  className,
  collapsed = false,
  onCollapsedChange,
  ...data
}: RailData & {
  className?: string;
  /** Desktop: the remembered show / hide choice. Ignored below 1280 (always the strip there). */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
}) {
  const id = useId();
  const belowDesktop = useIsBelowDesktop();
  const [overlay, setOverlay] = useState(false);
  const narrow = belowDesktop || collapsed; // the width the rail is heading to
  // Hiding: the full rail stays inside while the edge slides in (.motion-rail), then the strip swaps in.
  const [closing, setClosing] = useState(false);
  // The edge only animates — and swapped content only fades — after a toggle, never on load.
  const [toggled, setToggled] = useState(false);
  const showStrip = narrow && !closing;
  const aside = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLButtonElement>(null);
  // Focus follows the swap: ⊟ → the strip, the strip → ⊟ (only after a click / key press, never on load).
  const focusNext = useRef<"strip" | "toggle" | null>(null);
  useEffect(() => {
    const target = focusNext.current === "strip" ? strip.current : focusNext.current === "toggle" ? toggle.current : null;
    if (!target) return;
    focusNext.current = null;
    target.focus({ preventScroll: true });
  }, [showStrip]);
  // Fallback for a transitionend that never comes (tab hidden, interrupted by a resize).
  useEffect(() => {
    if (!closing) return;
    const t = setTimeout(() => setClosing(false), 400);
    return () => clearTimeout(t);
  }, [closing]);

  const hide = () => {
    setToggled(true);
    focusNext.current = "strip";
    if (!prefersReducedMotion()) setClosing(true);
    onCollapsedChange?.(true);
  };
  const show = () => {
    if (belowDesktop) return setOverlay(true);
    setToggled(true);
    setClosing(false);
    focusNext.current = "toggle";
    onCollapsedChange?.(false);
  };

  return (
    <aside
      ref={aside}
      id={id}
      aria-label={railLabel}
      data-rail={narrow ? "collapsed" : "expanded"}
      data-animate={toggled || undefined}
      onTransitionEnd={(e) => e.target === aside.current && e.propertyName === "width" && setClosing(false)}
      className={cn(
        "motion-rail flex shrink-0 justify-end overflow-hidden border-l border-border-default bg-surface-default",
        narrow ? "w-(--spacing-tablet-rail-width)" : "w-(--spacing-desktop-rail-width)",
        className,
      )}
    >
      {showStrip ? (
        <CollapsedRail key="strip" id={id} data={data} stripRef={strip} className={cn(toggled && "motion-swap")} onShow={show} />
      ) : (
        <ExpandedRail key="rail" id={id} data={data} toggleRef={toggle} className={cn(toggled && !closing && "motion-swap")} onToggle={closing ? show : hide} />
      )}
      {belowDesktop && <RailOverlay open={overlay} onClose={() => setOverlay(false)} data={data} />}
    </aside>
  );
}
