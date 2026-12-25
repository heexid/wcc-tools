"use client";

import { Suspense, useCallback, useEffect, useId, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { cn } from "@/components/ds/cn";
import { cascadeChildren, useEntrance } from "@/components/ds/useEntrance";
import { Toast, ToastRegion, type ToastTone } from "@/components/ds/Feedback";
import { Button } from "@/components/ds/Button";
import { Dialog } from "@/components/ds/Dialog";
import { ActionBar, BottomSheet } from "@/components/ds/BottomSheet";
import { useIsMobile } from "@/components/ds/useBreakpoint";
import { Icon } from "@/components/ds/Icon";
import { Pagination } from "@/components/ds/Pagination";
import { SearchField } from "@/components/ds/SearchField";
import { Toggle } from "@/components/ds/Toggle";
import { Txt } from "@/components/ds/Txt";
import { usePresence } from "@/components/ds/usePresence";
import { EMPTY_PAYMENT, PaymentInstructionModal, type PaymentDraft } from "@/components/payment-instructions/PaymentInstructionModal";
import { AppShell } from "@/components/shell/AppShell";
import { listPaymentInstructions, setPaymentInstructionActive } from "@/lib/data/repo";
import { fetchCached, peek } from "@/lib/data/cache";
import { announcePaymentInstructions, usePaymentInstructionsSync } from "@/lib/data/payment-sync";
import type { PaymentInstructionRow } from "@/lib/data/types";
import { formatDate } from "@/lib/format";
import { useIsReadOnly } from "@/lib/role";

// Figma: Payment Instructions P01–P09 (PAYMENT-INSTRUCTIONS-PLAN, decided 2026-12-25). The Package library's layout:
// title + "New payment instruction", 280 search, table card (header 36, rows 62, columns 644 / 180 / 140 / 160 / 120 /
// 96, footer 52). No delete: a Status toggle turns one Off (hidden from the booking dropdown, kept by its bookings).
// Turning Off the last one that is On asks first (P06). `?new=1` opens New payment instruction (the booking form's
// "Add payment instruction" link opens this page in a new tab); creating one there tells the form's tab to select it.

const COLS = {
  name: "min-w-0 flex-1",
  number: "w-[calc(var(--spacing-64)*2+var(--spacing-48)+var(--spacing-4))]", // 180
  bookings: "w-[calc(var(--spacing-64)*2+var(--spacing-12))]", // 140
  updated: "w-[calc(var(--spacing-64)*2+var(--spacing-32))]", // 160
  status: "w-[calc(var(--spacing-64)+var(--spacing-48)+var(--spacing-8))]", // 120
  actions: "w-[calc(var(--spacing-64)+var(--spacing-32))]", // 96
};
const PAGE_SIZE = 10;
const listKey = (search: string) => `payment-instructions:${search}`;
const bookingsText = (n: number) => (n === 0 ? "No bookings" : `${n} ${n === 1 ? "booking" : "bookings"}`);

/** P06: turning Off the only instruction that is On. New bookings can't be saved until one is On again. */
function LastOnDialog({ row, busy, onCancel, onConfirm }: { row: PaymentInstructionRow | null; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const titleId = useId();
  const [shown, setShown] = useState(row); // keep content while the exit animation runs
  if (row && row !== shown) setShown(row);
  const r = row ?? shown;
  const mobile = useIsMobile();
  const title = `Turn off “${r?.receiptName ?? ""}”?`;
  const text = `It’s the only payment instruction that’s On. New bookings can’t be saved until one is On again. ${
    r?.bookings ? `The ${bookingsText(r.bookings).toLowerCase()} that use it keep it.` : ""
  }`.trim();
  const actions = (
    <>
      <Button variant="secondary" data-cancel disabled={busy} onClick={onCancel}>
        Keep it On
      </Button>
      <Button loading={busy} onClick={onConfirm}>
        {busy ? "Turning off…" : "Turn off"}
      </Button>
    </>
  );
  if (mobile)
    return (
      <BottomSheet open={!!row} locked={busy} onClose={onCancel} role="alertdialog" title={title} initialFocus="[data-cancel]">
        <p className="text-body text-text-secondary">{text}</p>
        <div className="flex gap-compact pt-4 *:flex-1">{actions}</div>
      </BottomSheet>
    );
  return (
    <Dialog open={!!row} locked={busy} onClose={onCancel} role="alertdialog" labelledBy={titleId} top="confirm" width="w-[calc(var(--spacing-64)*7-var(--spacing-8))]" initialFocus="[data-cancel]">
      <div className="flex gap-base p-group">
        <span className="flex size-[calc(var(--spacing-32)+var(--spacing-8))] shrink-0 items-center justify-center rounded-pill bg-surface-warning text-status-warning">
          <Icon name="wallet" className="size-icon-md" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-tight">
          <h2 id={titleId} className="text-heading-section text-text-primary">
            {title}
          </h2>
          <p className="text-body text-text-secondary">{text}</p>
        </div>
      </div>
      <footer className="flex justify-end gap-compact border-t border-border-default bg-surface-subtle px-group py-base">{actions}</footer>
    </Dialog>
  );
}

function PaymentInstructionLibrary() {
  const params = useSearchParams();
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [initial] = useState(() => peek<[PaymentInstructionRow[], PaymentInstructionRow[]]>(listKey(""))?.value);
  const [rows, setRows] = useState<PaymentInstructionRow[] | null>(initial?.[0] ?? null);
  const [all, setAll] = useState<PaymentInstructionRow[]>(initial?.[1] ?? []);
  const readOnly = useIsReadOnly();
  const [editing, setEditing] = useState<PaymentDraft | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [lastOn, setLastOn] = useState<PaymentInstructionRow | null>(null);
  const [toast, setToastState] = useState<{ text: string; tone: ToastTone; open: boolean } | null>(null);
  const setToast = (text: string, tone: ToastTone = "success") => setToastState({ text, tone, open: true });
  const t = usePresence(!!toast?.open);
  const entering = useEntrance();
  const mobile = useIsMobile();

  const load = useCallback(async () => {
    const [found, everything] = await fetchCached(listKey(search), () => Promise.all([listPaymentInstructions({ search }), listPaymentInstructions({})]));
    setRows(found);
    setAll(everything);
  }, [search]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- data loads from the client-side store
  useEffect(() => void load(), [load]);
  usePaymentInstructionsSync(() => void load());
  useEffect(() => {
    if (!toast?.open) return;
    const id = setTimeout(() => setToastState((v) => v && { ...v, open: false }), 4000);
    return () => clearTimeout(id);
  }, [toast]);
  // ?new=1 (from the booking form): open New payment instruction once, then drop the parameter.
  const wantsNew = params.get("new") === "1";
  useEffect(() => {
    if (!wantsNew || readOnly) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- opening the modal the link asked for
    setEditing(EMPTY_PAYMENT);
    router.replace("/payment-instructions", { scroll: false });
  }, [wantsNew, readOnly, router]);

  const onCount = all.filter((p) => p.isActive).length;
  const pages = Math.max(1, Math.ceil((rows?.length ?? 0) / PAGE_SIZE));
  const visible = useMemo(() => (rows ?? []).slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [rows, page]);
  const toDraft = (p: PaymentInstructionRow): PaymentDraft => ({ id: p.id, receiptName: p.receiptName, accountNumber: p.accountNumber, accountName: p.accountName, bookings: p.bookings, pendingBookings: p.pendingBookings });

  const setActive = async (p: PaymentInstructionRow, active: boolean) => {
    if (togglingId) return;
    setTogglingId(p.id);
    const r = await setPaymentInstructionActive(p.id, active)
      .catch(() => null)
      .finally(() => setTogglingId(null));
    setLastOn(null);
    if (!r) return setToast("Couldn’t change the status. Check your connection and try again.", "danger");
    if (!r.ok) setToast(`Another payment instruction that’s On has this bank and account number — turn that one Off first`, "danger");
    else setToast(active ? `“${p.receiptName}” is On` : `“${p.receiptName}” is Off — hidden from new bookings`);
    announcePaymentInstructions({ type: "changed" });
    void load();
  };
  const toggle = (p: PaymentInstructionRow, next: boolean) => {
    if (!next && p.isActive && onCount === 1) return setLastOn(p); // P06
    void setActive(p, next);
  };

  const nothingAtAll = rows !== null && !search && all.length === 0;
  const noMatch = rows !== null && rows.length === 0 && !!search;
  const subtitle = readOnly ? "Accounts your clients pay to. Only admins can add, edit or turn them On/Off." : "Accounts your clients pay to. Each booking picks one. Turn one Off to hide it from the booking dropdown.";
  const summary = `Showing ${search ? `${rows?.length ?? 0} of ${all.length}` : (rows?.length ?? 0)} payment ${all.length === 1 && !search ? "instruction" : "instructions"} · ${onCount} On`;

  return (
    <>
      <main data-cascade className={cn("flex flex-col gap-inset px-section py-section max-tablet:flex-1 max-tablet:gap-control max-tablet:px-layout-gutter max-tablet:pt-20 max-tablet:pb-group", entering && cascadeChildren())}>
        <div className="flex items-center gap-compact">
          <div className="flex flex-col gap-2">
            <h1 tabIndex={-1} className="flex text-heading-page text-text-primary outline-none">
              <Txt>Payment instructions</Txt>
            </h1>
            <p className="text-caption text-text-secondary">{subtitle}</p>
          </div>
          <span className="flex-1" />
          {!readOnly && !mobile && (
            <Button icon="plus" onClick={() => setEditing(EMPTY_PAYMENT)}>
              New payment instruction
            </Button>
          )}
        </div>

        {!nothingAtAll && (
          <div className="flex items-center justify-end">
            <SearchField
              aria-label="Search payment instruction"
              placeholder="Search payment instruction"
              value={search}
              onValueChange={(v) => (setSearch(v), setPage(1))}
              className="w-[calc(var(--spacing-64)*4+var(--spacing-24))] max-tablet:w-full"
            />
          </div>
        )}

        {mobile && !nothingAtAll && !noMatch && (
          <>
            <p aria-live="polite" className="text-caption text-text-secondary">
              {rows === null ? "" : summary}
            </p>
            <ul aria-label="Payment instructions" className="flex flex-col gap-control">
              {(rows ?? []).map((p) => (
                <li key={p.id}>
                  <PaymentCard p={p} readOnly={readOnly} busy={togglingId === p.id} locked={!!togglingId} onEdit={() => setEditing(toDraft(p))} onToggle={(v) => toggle(p, v)} />
                </li>
              ))}
            </ul>
          </>
        )}

        <section aria-label="Payment instructions" className={cn("flex flex-col overflow-hidden rounded-card border border-border-default bg-surface-default", mobile && !nothingAtAll && !noMatch && "hidden")}>
          {nothingAtAll ? (
            <div className="flex flex-col items-center gap-base py-region">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/assets/tile-payments.png" srcSet="/assets/tile-payments.png 1x, /assets/tile-payments@2x.png 2x" alt="" className="block size-[calc(var(--spacing-48)+var(--spacing-8))]" />
              <h2 className="flex text-heading-section text-text-primary">
                <Txt>No payment instructions yet</Txt>
              </h2>
              <p className="w-[calc(var(--spacing-64)*6+var(--spacing-32)+var(--spacing-4))] text-center text-body text-text-secondary max-tablet:w-full max-tablet:px-base">
                {readOnly ? "An admin adds the bank accounts your clients pay to." : "Add the bank account your clients pay to. Bookings need one before they can be saved."}
              </p>
              {!readOnly && (
                <Button icon="plus" onClick={() => setEditing(EMPTY_PAYMENT)}>
                  Add first payment instruction
                </Button>
              )}
            </div>
          ) : (
            <div role="table" aria-label="Payment instructions" aria-busy={rows === null || undefined} className="flex flex-col">
              <div role="row" className="flex h-table-header-height items-center bg-surface-header px-base text-caption text-text-secondary max-tablet:hidden">
                <span role="columnheader" className={COLS.name}>Payment receipt name</span>
                <span role="columnheader" className={COLS.number}>Account number</span>
                <span role="columnheader" className={COLS.bookings}>Bookings</span>
                <span role="columnheader" className={COLS.updated}>Last updated</span>
                <span role="columnheader" className={COLS.status}>Status</span>
                <span role="columnheader" className={COLS.actions}>
                  <span className="sr-only">Actions</span>
                </span>
              </div>
              {noMatch ? (
                <div className="flex flex-col items-center gap-base py-region">
                  <Icon name="search" className="size-32 text-text-tertiary" />
                  <h2 className="flex text-heading-section text-text-primary">
                    <Txt>{`No payment instructions match “${search.trim()}”`}</Txt>
                  </h2>
                  <p className="text-center text-body text-text-secondary max-tablet:px-base">Try another bank name or account number.</p>
                  <Button variant="secondary" onClick={() => setSearch("")}>
                    Clear search
                  </Button>
                </div>
              ) : (
                visible.map((p) => (
                  <div key={p.id} role="row" className="flex h-table-row-height items-center border-b border-border-default px-base">
                    <div role="cell" className={`${COLS.name} flex flex-col gap-2`}>
                      <span className={cn("truncate text-caption-strong", p.isActive ? "text-text-primary" : "text-text-secondary")}>{p.receiptName}</span>
                      <span className="truncate text-caption text-text-secondary">a.n. {p.accountName}</span>
                    </div>
                    <div role="cell" className={cn(COLS.number, "text-body", p.isActive ? "text-text-primary" : "text-text-secondary")}>
                      {p.accountNumber}
                    </div>
                    <div role="cell" className={`${COLS.bookings} text-caption text-text-primary`}>
                      {bookingsText(p.bookings)}
                    </div>
                    <div role="cell" className={`${COLS.updated} text-caption text-text-secondary`}>
                      {formatDate(p.updatedAt)}
                    </div>
                    <div role="cell" className={`${COLS.status} flex items-center`}>
                      <Toggle checked={p.isActive} label={p.isActive ? "On" : "Off"} aria-label={`${p.receiptName} ${p.accountNumber}: ${p.isActive ? "On" : "Off"}`} disabled={readOnly || (!!togglingId && togglingId !== p.id)} busy={togglingId === p.id} onChange={(v) => toggle(p, v)} />
                    </div>
                    <div role="cell" className={`${COLS.actions} flex items-center justify-end`}>
                      {!readOnly && (
                        <Button variant="ghost" onClick={() => setEditing(toDraft(p))} aria-label={`Edit ${p.receiptName} ${p.accountNumber}`}>
                          Edit
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
              {!noMatch && !mobile && (
                <div className="flex h-[calc(var(--spacing-48)+var(--spacing-4))] items-center justify-between px-base">
                  <p className="text-ui-input text-text-secondary">{rows === null ? "" : summary}</p>
                  <Pagination page={page} pages={pages} onPage={setPage} />
                </div>
              )}
            </div>
          )}
        </section>

        <PaymentInstructionModal
          key={editing ? (editing.id ?? "new") : "closed"}
          draft={editing}
          onClose={() => setEditing(null)}
          onSaved={(m, row) => {
            const created = !editing?.id;
            setEditing(null);
            setToast(m);
            announcePaymentInstructions(created ? { type: "created", id: row.id } : { type: "changed" });
            void load();
          }}
        />
        <LastOnDialog row={lastOn} busy={!!togglingId} onCancel={() => setLastOn(null)} onConfirm={() => lastOn && setActive(lastOn, false)} />
        {t.mounted && (
          <ToastRegion>
            <Toast presence={t.presence} tone={toast?.tone}>
              {toast?.text}
            </Toast>
          </ToastRegion>
        )}
      </main>
      {mobile && !readOnly && !nothingAtAll && (
        <ActionBar className="sticky bottom-0 z-30">
          <Button icon="plus" onClick={() => setEditing(EMPTY_PAYMENT)}>
            New payment instruction
          </Button>
        </ActionBar>
      )}
    </>
  );
}

/** Mobile list item (no Figma frame: desktop-only hi-fi, review answer 3): the Package card's layout — bank + number,
 *  "a.n." name, usage · updated, and the Status toggle; the card's Edit button opens the modal. */
function PaymentCard({ p, readOnly, busy, locked, onEdit, onToggle }: { p: PaymentInstructionRow; readOnly: boolean; busy: boolean; locked: boolean; onEdit: () => void; onToggle: (v: boolean) => void }) {
  return (
    <div className="flex w-full flex-col gap-tight rounded-card border border-border-default bg-surface-default p-base">
      <span className="flex items-center gap-compact">
        <span className={cn("min-w-0 flex-1 truncate text-body-strong", p.isActive ? "text-text-primary" : "text-text-secondary")}>{p.receiptName}</span>
        <Txt className="shrink-0 text-body text-text-primary">{p.accountNumber}</Txt>
      </span>
      <span className="truncate text-caption text-text-secondary">a.n. {p.accountName}</span>
      <span className="flex items-center gap-compact">
        <span className="min-w-0 flex-1 truncate text-caption text-text-secondary">{`${bookingsText(p.bookings)} · Updated ${formatDate(p.updatedAt)}`}</span>
        <Toggle checked={p.isActive} label={p.isActive ? "On" : "Off"} aria-label={`${p.receiptName} ${p.accountNumber}: ${p.isActive ? "On" : "Off"}`} disabled={readOnly || (locked && !busy)} busy={busy} onChange={onToggle} />
      </span>
      {!readOnly && (
        <Button variant="secondary" onClick={onEdit} aria-label={`Edit ${p.receiptName} ${p.accountNumber}`} className="mt-micro w-full">
          Edit
        </Button>
      )}
    </div>
  );
}

export default function PaymentInstructionsPage() {
  return (
    <AppShell module="payments">
      <Suspense>
        <PaymentInstructionLibrary />
      </Suspense>
    </AppShell>
  );
}
