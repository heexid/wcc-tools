"use client";

import { useId, useRef, useState } from "react";
import { Button } from "@/components/ds/Button";
import { FieldHelper, FieldLabel } from "@/components/ds/InputField";
import { Icon } from "@/components/ds/Icon";
import { Txt } from "@/components/ds/Txt";
import { cn } from "@/components/ds/cn";
import { usePresence } from "@/components/ds/usePresence";
import { useDismiss } from "@/components/shell/useDismiss";
import { paymentDetail } from "@/lib/booking/payment";
import type { PaymentInstruction, PaymentInstructionRow } from "@/lib/data/types";

// Figma Booking components › "Payment instruction card" (78:116273, 9 states), "Payment instruction option" (403:44843)
// and "Payment instruction dropdown" (403:45090); Bookings lane K (K1–K10). The card is the dropdown's trigger: a new
// booking starts Empty and must pick one (K1 / K4); the list shows the instructions that are On, with Add (opens
// /payment-instructions?new=1 in a new tab, K5 / K6) and Manage. An edited booking shows the details it keeps, tagged
// Off / Not in library / Updated in library (K8–K10).

export type PaymentTag = "off" | "not-in-library" | "updated";
const TAG: Record<PaymentTag, { label: string; className: string }> = {
  off: { label: "Off", className: "h-[calc(var(--spacing-20)+var(--spacing-2))] border border-border-default bg-surface-subtle text-text-secondary" },
  "not-in-library": { label: "Not in library", className: "h-[calc(var(--spacing-20)+var(--spacing-2))] border border-border-default bg-surface-subtle text-text-secondary" },
  updated: { label: "Updated in library", className: "h-20 bg-surface-warning text-text-primary" },
};

const EMPTY_DETAIL = "The account your client pays to, printed on every invoice";

/** 36 icon tile (radius control): surface/accent + wallet text/accent; Empty: surface/subtle + text/tertiary. */
function WalletTile({ muted }: { muted?: boolean }) {
  return (
    <span className={cn("flex size-[calc(var(--spacing-32)+var(--spacing-4))] shrink-0 items-center justify-center rounded-control", muted ? "bg-surface-subtle text-text-tertiary" : "bg-surface-accent text-text-accent")}>
      <Icon name="wallet" className="size-[calc(var(--spacing-16)+var(--spacing-2))]" />
    </span>
  );
}

/** Title row: bank (Body Strong) + optional tag (Text/Micro, pad 0/tight, radius pill); detail Caption text/secondary. */
function CardText({ value, tag }: { value: PaymentInstruction | null; tag?: PaymentTag }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="flex min-w-0 items-center gap-tight">
        <Txt className={cn("truncate text-body-strong", value ? "text-text-primary" : "text-text-secondary")}>{value ? value.receiptName : "Choose payment instruction"}</Txt>
        {tag && <span className={cn("flex shrink-0 items-center rounded-pill px-tight text-micro", TAG[tag].className)}>{TAG[tag].label}</span>}
      </span>
      <span className="text-caption text-text-secondary tablet:truncate">{value ? paymentDetail(value) : EMPTY_DETAIL}</span>
    </span>
  );
}

const cardBox = "flex w-full items-center gap-control rounded-card border bg-surface-default p-base text-left";

/** Payment instruction card, State=Read-only (and the Ready checklist preview): no chevron, not interactive. */
export function PaymentInstructionCard({ value, tag, className }: { value: PaymentInstruction; tag?: PaymentTag; className?: string }) {
  return (
    <div className={cn(cardBox, "border-border-default", className)}>
      <WalletTile />
      <CardText value={value} tag={tag} />
    </div>
  );
}

/** Read-only "Payment instruction" field (booking detail / canceled booking): UI/Field Label + card (gap micro). */
export function PaymentInstructionField({ value, tag }: { value: PaymentInstruction; tag?: PaymentTag }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex w-full flex-col gap-micro">
      <span id={id} className="flex text-ui-field-label text-text-secondary">
        <Txt>Payment instruction</Txt>
      </span>
      <PaymentInstructionCard value={value} tag={tag} />
    </div>
  );
}

const same = (a: PaymentInstruction, b: PaymentInstruction) => a.receiptName === b.receiptName && a.accountNumber === b.accountNumber && a.accountName === b.accountName;

/** What the card shows for the current pick, and its tag (decisions D12–D16). */
export function paymentView(a: { selectedId: string; refresh: boolean; saved: { id: string | null; snapshot: PaymentInstruction } | null; instructions: PaymentInstructionRow[] }) {
  const item = a.instructions.find((p) => p.id === a.selectedId);
  const keepsSaved = !!a.saved && (a.selectedId === "" || a.selectedId === a.saved.id) && !a.refresh;
  const value: PaymentInstruction | null = keepsSaved ? a.saved!.snapshot : (item ?? null);
  let tag: PaymentTag | undefined;
  if (item && !item.isActive) tag = "off";
  else if (keepsSaved && !a.saved!.id) tag = "not-in-library";
  else if (keepsSaved && item && !same(item, a.saved!.snapshot)) tag = "updated";
  return { value, tag, item };
}

const SEARCH_FROM = 6; // the Search variant: from six instructions up

/**
 * Payment instruction field of the booking form (Others section, K1–K10). Trigger = the card: Empty (border/control),
 * Hover (border/hover), Error (status/danger + helper), Filled (border/default), Open (accent/primary + focus ring);
 * chevron 16. Dropdown (above the card, 6 px, full width): options (pad compact/10, gap 10, radius 6, 36 tile ·
 * bank Body Strong / detail Caption · ✓; selected surface/accent), Search from six; footer: "+ Add payment instruction"
 * (new tab, ?new=1) · "Manage" (new tab). Empty library (K5): title · hint · primary Add. Loading / error variants.
 */
export function PaymentInstructionPicker({
  selectedId,
  refresh,
  saved,
  instructions,
  loading,
  failed,
  error,
  readOnly,
  onChange,
  onUseLatest,
  onOpen,
}: {
  selectedId: string;
  refresh: boolean;
  saved: { id: string | null; snapshot: PaymentInstruction } | null;
  instructions: PaymentInstructionRow[];
  loading?: boolean;
  failed?: boolean;
  error?: string;
  readOnly?: boolean;
  onChange: (id: string) => void;
  onUseLatest: () => void;
  /** Opening the list re-reads the library (another tab may have changed it). */
  onOpen: () => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { mounted, presence } = usePresence(open);
  useDismiss(open, () => setOpen(false), { panel, trigger: box });
  const { value, tag, item } = paymentView({ selectedId, refresh, saved, instructions });
  const active = instructions.filter((p) => p.isActive);
  const needle = q.trim().toLowerCase();
  const shown = active.filter((p) => !needle || `${p.receiptName} ${p.accountNumber} ${p.accountName}`.toLowerCase().includes(needle));
  const pick = (p: PaymentInstructionRow) => {
    onChange(p.id);
    setOpen(false);
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  };

  if (readOnly && value)
    return <PaymentInstructionField value={value} tag={tag} />;

  return (
    <div className="flex w-full flex-col gap-micro">
      <FieldLabel required htmlFor={id}>
        Payment instruction
      </FieldLabel>
      <div ref={box} className="relative w-full">
        <button
          id={id}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          data-invalid={!!error || undefined}
          aria-describedby={`${id}-msg`}
          aria-label={`Payment instruction (required): ${value ? `${value.receiptName}, ${paymentDetail(value)}` : "none chosen"}${tag ? `, ${TAG[tag].label}` : ""}`}
          onClick={() => {
            if (!open) {
              setQ("");
              onOpen();
            }
            setOpen(!open);
          }}
          className={cn(
            cardBox,
            "group cursor-pointer outline-none transition-[border-color,box-shadow] duration-(--dur-hover) ease-(--ease-hover) focus-visible:shadow-focus-ring",
            open ? "border-accent-primary shadow-focus-ring" : error ? "border-status-danger" : value ? "border-border-default hover:border-border-hover" : "border-border-control hover:border-border-hover",
          )}
        >
          <WalletTile muted={!value} />
          <CardText value={value} tag={tag} />
          <Icon name="chevron-down" className={cn("size-icon-sm shrink-0 text-text-secondary transition-transform duration-(--dur-hover)", open && "rotate-180")} />
        </button>
        {mounted && (
          <div
            ref={panel}
            role="dialog"
            aria-label="Payment instructions"
            {...presence}
            className="motion-popover absolute bottom-[calc(100%+var(--spacing-6))] left-0 z-30 flex w-full flex-col gap-micro rounded-card border border-border-default bg-surface-default p-popover-inset shadow-floating [--transform-origin:bottom_left]"
          >
            {loading ? (
              <div aria-busy="true" aria-label="Loading payment instructions" className="flex flex-col gap-micro">
                {[0, 1, 2].map((k) => (
                  <span key={k} className="flex items-center gap-[calc(var(--spacing-12)-var(--spacing-2))] px-[calc(var(--spacing-12)-var(--spacing-2))] py-compact">
                    <span className="size-[calc(var(--spacing-32)+var(--spacing-4))] shrink-0 rounded-control bg-surface-subtle" />
                    <span className="flex flex-1 flex-col gap-tight">
                      <span className="h-12 w-1/4 rounded-small bg-surface-subtle" />
                      <span className="h-12 w-1/2 rounded-small bg-surface-subtle" />
                    </span>
                  </span>
                ))}
              </div>
            ) : failed ? (
              <div className="flex flex-col items-center gap-compact px-group py-group text-center">
                <p className="flex text-heading-subsection text-text-primary">
                  <Txt>Couldn’t load payment instructions</Txt>
                </p>
                <Button variant="secondary" onClick={onOpen}>
                  Try again
                </Button>
              </div>
            ) : active.length === 0 ? (
              <div className="flex flex-col items-center gap-compact px-group py-group text-center">
                <p className="flex text-heading-subsection text-text-primary">
                  <Txt>No payment instructions yet</Txt>
                </p>
                <p className="text-caption text-text-secondary">Add the bank account your client pays to. It opens in a new tab.</p>
                <a href="/payment-instructions?new=1" target="_blank" rel="noopener" onClick={() => setOpen(false)} className="mt-tight">
                  <Button tabIndex={-1} icon="plus" className="pointer-events-none">
                    Add payment instruction
                  </Button>
                </a>
              </div>
            ) : (
              <>
                {active.length >= SEARCH_FROM && (
                  <label className="flex h-[calc(var(--spacing-32)+var(--spacing-6))] shrink-0 items-center gap-compact rounded-control bg-surface-subtle px-[calc(var(--spacing-12)-var(--spacing-2))]">
                    <Icon name="search" className="size-icon-sm text-text-tertiary" />
                    <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search payment instruction" aria-label="Search payment instruction" className="min-w-0 flex-1 bg-transparent text-ui-input text-text-primary outline-none placeholder:text-text-placeholder" />
                  </label>
                )}
                <ul role="listbox" aria-label="Payment instructions" className="flex max-h-[calc(var(--spacing-64)*5)] flex-col gap-micro overflow-y-auto">
                  {shown.length === 0 && <li className="px-[calc(var(--spacing-12)-var(--spacing-2))] py-compact text-caption text-text-secondary">{`No payment instructions match “${q.trim()}”`}</li>}
                  {shown.map((p) => {
                    const on = p.id === (item?.id ?? "");
                    return (
                      <li key={p.id} role="option" aria-selected={on}>
                        <button
                          type="button"
                          autoFocus={on && active.length < SEARCH_FROM}
                          onClick={() => pick(p)}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-[calc(var(--spacing-12)-var(--spacing-2))] rounded-6 px-[calc(var(--spacing-12)-var(--spacing-2))] py-compact text-left outline-none focus-visible:shadow-focus-ring",
                            "transition-[background-color] duration-(--dur-hover) ease-(--ease-hover)",
                            on ? "bg-surface-accent" : "hover:bg-surface-subtle",
                          )}
                        >
                          <WalletTile />
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-body-strong text-text-primary">{p.receiptName}</span>
                            <span className="truncate text-caption text-text-secondary">{paymentDetail(p)}</span>
                          </span>
                          <Icon name="check" className={cn("size-icon-sm text-text-accent", !on && "opacity-0")} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <div className="flex shrink-0 items-center justify-between border-t border-border-default px-[calc(var(--spacing-12)-var(--spacing-2))] pt-[calc(var(--spacing-12)-var(--spacing-2))] pb-tight">
              {active.length > 0 || loading || failed ? (
                <a href="/payment-instructions?new=1" target="_blank" rel="noopener" onClick={() => setOpen(false)} className="flex items-center gap-tight rounded-small text-caption-strong text-text-accent outline-none hover:underline focus-visible:shadow-focus-ring">
                  <Icon name="plus" className="size-icon-sm" />
                  <Txt>Add payment instruction</Txt>
                  <span className="sr-only">(opens in new tab)</span>
                </a>
              ) : (
                <span />
              )}
              <a href="/payment-instructions" target="_blank" rel="noopener" className="flex items-center gap-tight rounded-small text-caption-strong text-text-accent outline-none hover:underline focus-visible:shadow-focus-ring">
                <Icon name="external-link" className="size-icon-sm" />
                <Txt>Manage</Txt>
                <span className="sr-only">payment instructions (opens in new tab)</span>
              </a>
            </div>
          </div>
        )}
      </div>
      <FieldHelper id={`${id}-msg`} error={!!error}>
        {error ? error : tag === "updated" && item ? (
          <span>
            {`Library now has ${paymentDetail(item)}. Issued invoices keep the old details. `}
            <button type="button" onClick={onUseLatest} className="cursor-pointer rounded-small text-caption-strong text-text-accent outline-none hover:underline focus-visible:shadow-focus-ring">
              Use latest
            </button>
          </span>
        ) : undefined}
      </FieldHelper>
    </div>
  );
}
