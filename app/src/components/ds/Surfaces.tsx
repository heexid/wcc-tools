import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { TrendBadge } from "./Badges";
import { Tooltip } from "./Tooltip";
import { Txt } from "./Txt";
import { useIconRoom } from "./useIconRoom";
import { cn, type ForceState } from "./cn";
import type { Presence } from "./usePresence";

// Figma: Cards, table & overlays → Metric card (20:1472), Modal (20:1584);
// Pattern · Navigation → Shell/Popover (20:4550), Menu item (20:4573).

/** Metric card: pad inset (20), gap group (24), Gradient/Metric Glow, 1px border, radius card, Shadow/Card.
 *  Narrow cards (rail open, tablet, mobile swipe row): the label wraps (balanced) instead of overflowing, so a long
 *  "Outstanding balance on November" never pushes the icons out — first the decorative icon gives way when that alone
 *  keeps the label on one line (useIconRoom: 1440 with the rail open), else the label wraps — and the value block sits at the card's foot so the
 *  values of a row stay level when one label wraps; under 200 of content the decorative icon goes; a text value
 *  scales down from Display/Metric (28) just enough to fit its card (`fitValue`). Wide cards render as in Figma. */
/** A one-line value's font size: Display/Metric (28), smaller only when the card is too narrow for it. Inter's figures and
 *  Rp text run about 0.54 em per character at this size (measured), plus a little room for the letter-spacing. */
export const fitValue = (text: string) => `min(var(--text-display-metric), calc(100cqi / ${(text.length * 0.54 + 0.2).toFixed(2)}))`;

export function MetricCard({
  label,
  info,
  icon,
  value,
  trend,
  period,
  trendRoom,
  className,
}: {
  label: ReactNode;
  info?: string;
  icon: IconName;
  value: ReactNode;
  trend?: { value: string; direction: "up" | "down"; tone: "positive" | "negative" };
  period?: ReactNode;
  /** Another card in the row shows a trend badge: keep the caption row a badge tall so the values stay level. */
  trendRoom?: boolean;
  className?: string;
}) {
  const { header, drop } = useIconRoom([label, info]);
  return (
    <section className={cn("@container/metric flex flex-col justify-between gap-group rounded-card border border-border-default [background:var(--gradient-metric-glow)] p-inset shadow-card", className)}>
      <header ref={header} className="flex w-full items-center gap-tight">
        <h3 className="flex min-w-0 text-metric-label text-text-secondary [text-wrap:balance]">
          <span>{label}</span>
        </h3>
        {info && (
          <Tooltip content={info} variant="popover" tappable>
            <button type="button" aria-label={`About ${typeof label === "string" ? label : "this metric"}`} className="relative flex shrink-0 cursor-default rounded-pill text-text-secondary max-tablet:before:absolute max-tablet:before:-inset-12 max-tablet:before:content-[''] outline-none focus-visible:shadow-focus-ring">
              <Icon name="info" className="size-[calc(var(--spacing-12)+var(--spacing-2))]" />
            </button>
          </Tooltip>
        )}
        <span className="flex-1" />
        <Icon name={icon} className={cn("size-icon-lg shrink-0 text-accent-primary @max-[200px]/metric:hidden", drop && "hidden")} />
      </header>
      <div className="flex flex-col gap-compact">
        <p className="flex text-display-metric text-text-primary whitespace-nowrap" style={typeof value === "string" ? { fontSize: fitValue(value) } : undefined}>
          <Txt>{value}</Txt>
        </p>
        {(trend || period) && (
          // When a card in the row has a trend badge (`trendRoom`), every caption row is a badge tall (micro line + 2 × 3
          // pad), text at the top: values stay level (the value block sits at the card's foot). No badges: as in Figma.
          <div className={cn("flex gap-compact", trend ? "items-center" : "items-start", (trend || trendRoom) && "min-h-[calc(var(--text-micro--line-height)+var(--spacing-6))]")}>
            {trend && <TrendBadge {...trend} />}
            {period && <Txt className="text-caption text-text-secondary">{period}</Txt>}
          </div>
        )}
      </div>
    </section>
  );
}

/** Close × + vertical divider + title — shared by Modal (icon 20, divider 20) and Shell/Popover (icon 24, divider 22). */
function OverlayTitle({ title, onClose, size, gap }: { title: ReactNode; onClose?: () => void; size: "modal" | "popover"; gap: string }) {
  return (
    <div className={cn("flex items-center", gap)}>
      <button type="button" aria-label="Close" onClick={onClose} className="cursor-pointer rounded-small text-text-primary outline-none focus-visible:shadow-focus-ring">
        <Icon name="x" className={size === "modal" ? "size-icon-md" : "size-icon-lg"} />
      </button>
      <span aria-hidden className={cn("w-px", size === "modal" ? "h-20 bg-border-default" : "h-[calc(var(--spacing-20)+var(--spacing-2))] bg-border-control")} />
      <h2 className="text-heading-module text-text-primary whitespace-nowrap">{title}</h2>
    </div>
  );
}

/**
 * Modal panel (no scrim / positioning — the slice that opens it adds those).
 * surface/header, radius card, Shadow/Floating. Header pad base/group, gap control.
 * Body: surface/default, 1px border, radius 12/12/0/0, pad group/group/section/group, gap base.
 * Footer: surface/default, top border, pad base/group, gap tight, right-aligned.
 */
export function ModalPanel({
  title,
  onClose,
  children,
  footer,
  className,
  titleId,
  presence,
}: {
  title: ReactNode;
  onClose?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  titleId?: string;
  /** From usePresence() — enables the enter/exit motion (motion.css .motion-modal). */
  presence?: Presence;
}) {
  return (
    <div role="dialog" aria-modal="true" aria-labelledby={titleId} {...presence} className={cn(presence && "motion-modal", "flex flex-col overflow-hidden rounded-card bg-surface-header shadow-floating", className)}>
      <header id={titleId} className="flex w-full items-center px-group py-base">
        <OverlayTitle title={title} onClose={onClose} size="modal" gap="gap-control" />
      </header>
      <div className="flex w-full flex-col gap-base rounded-t-card border border-border-default bg-surface-default px-group pt-group pb-section">{children}</div>
      {footer && <footer className="flex w-full justify-end gap-tight border-t border-border-default bg-surface-default px-group py-base">{footer}</footer>}
    </div>
  );
}

/**
 * Shell/Popover: pad popover/inset (6), surface/header, 1px border, radius card, Shadow/Floating.
 * Optional header (pad base/group, gap base). Panel: surface/default, 1px border, radius control,
 * pad group/group/section/group, gap group.
 */
export function ShellPopover({
  title,
  onClose,
  children,
  className,
  panelClassName,
  presence,
}: {
  title?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
  className?: string;
  panelClassName?: string;
  /** From usePresence() — enables the enter/exit motion (motion.css .motion-popover). Set --transform-origin to the trigger edge. */
  presence?: Presence;
}) {
  return (
    <div {...presence} className={cn(presence && "motion-popover", "flex flex-col rounded-card border border-border-default bg-surface-header p-popover-inset shadow-floating", className)}>
      {title && (
        <header className="flex w-full items-center px-group py-base">
          <OverlayTitle title={title} onClose={onClose} size="popover" gap="gap-base" />
        </header>
      )}
      <div className={cn("flex w-full flex-col gap-group rounded-control border border-border-default bg-surface-default px-group pt-group pb-section", panelClassName)}>
        {children}
      </div>
    </div>
  );
}

/** Menu item: h 32, pad micro/compact, gap compact, radius control, 24px icon, Text/Body. Hover: surface/subtle. */
export function MenuItem({
  icon,
  tone = "default",
  forceState,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; tone?: "default" | "danger"; forceState?: Extract<ForceState, "hover"> }) {
  return (
    <button
      type="button"
      role="menuitem"
      data-force={forceState}
      className={cn(
        "flex h-control-height w-full cursor-pointer items-center gap-compact rounded-control px-compact py-micro text-body outline-none",
        // Hover fades; arrow-key focus moves the highlight at once (keyboard never waits on motion).
        "transition-[background-color] duration-(--dur-hover) ease-(--ease-hover) focus-visible:duration-0 hover:bg-surface-subtle focus-visible:bg-surface-subtle data-[force=hover]:bg-surface-subtle",
        "text-text-primary", // Danger tone colours the icon only (Figma)
        className,
      )}
      {...rest}
    >
      <Icon name={icon} className={cn("size-icon-lg", tone === "danger" ? "text-status-danger" : "text-text-secondary")} />
      <Txt>{children}</Txt>
    </button>
  );
}

/** Figma DS Insight card (Danger / Warning): pad control, gap control, radius card, tone surface; metadata
 *  row (16px icon in status tone, Text/Micro title text/secondary, Text/Timestamp time text/tertiary),
 *  Text/Body message, secondary action button. */
export function InsightCard({
  tone,
  title,
  time,
  children,
  action,
}: {
  tone: "danger" | "warning";
  title: string;
  time: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <article className={cn("flex flex-col gap-control rounded-card p-control", tone === "danger" ? "bg-surface-danger" : "bg-surface-warning")}>
      <header className="flex items-center gap-tight">
        <Icon name="triangle-alert" className={cn("size-icon-sm", tone === "danger" ? "text-status-danger" : "text-status-warning")} />
        <h3 className="min-w-0 flex-1 text-micro text-text-secondary">{title}</h3>
        <span className="text-timestamp text-text-tertiary">{time}</span>
      </header>
      <p className="text-body text-text-primary">{children}</p>
      {action && <div className="flex">{action}</div>}
    </article>
  );
}
