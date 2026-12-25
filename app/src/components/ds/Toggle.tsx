"use client";

import { cn } from "./cn";

/**
 * Toggle (Figma Selection & navigation › Toggle 403:45151): 36×20 track, radius pill, pad 2; On accent/primary, Off
 * border/strong; 16 knob surface/default with Shadow/Card. Hover lifts the track, Focus adds the focus ring, Disabled
 * fades. A `role="switch"` button with a 44px tap area around the drawn 36×20 (review answer 2, 2026-12-25); the
 * optional label ("On" / "Off", Caption) sits beside it inside the same button.
 */
export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  busy,
  className,
  "aria-label": ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
  busy?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={() => !busy && onChange(!checked)}
      className={cn(
        "group relative flex cursor-pointer items-center gap-tight rounded-small outline-none disabled:cursor-not-allowed",
        // 44×44 tap target around the 36×20 track without changing the layout.
        "before:absolute before:top-1/2 before:-left-4 before:size-[calc(var(--spacing-32)+var(--spacing-12))] before:-translate-y-1/2 before:content-['']",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex h-20 w-[calc(var(--spacing-32)+var(--spacing-4))] shrink-0 items-center rounded-pill p-2 transition-colors duration-(--dur-press) ease-(--ease-out)",
          checked ? "bg-accent-primary group-hover:bg-accent-primary/85" : "bg-border-strong group-hover:bg-text-tertiary",
          "group-focus-visible:shadow-focus-ring group-disabled:opacity-50",
        )}
      >
        <span className={cn("size-16 rounded-pill bg-surface-default shadow-card transition-transform duration-(--dur-press) ease-(--ease-out)", checked && "translate-x-16")} />
      </span>
      {label && <span className={cn("text-caption", checked ? "text-text-primary" : "text-text-secondary")}>{label}</span>}
    </button>
  );
}
