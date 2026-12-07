"use client";

import { useEffect, useState } from "react";
import { cleanPayment, maskAccountNumber, PAYMENT_HELPER, validatePayment, type PaymentErrors } from "@/lib/booking/payment";
import { NetworkError, saveDefaultPayment, type PackageRow } from "@/lib/data/repo";
import type { PaymentInstruction } from "@/lib/data/types";
import { formatDemoDate, SETUP_DRAFT } from "@/lib/setup/rules";
import type { ISODate } from "@/lib/format";
import { Button, ButtonLink } from "@/components/ds/Button";
import { FormModal } from "@/components/ds/Dialog";
import { Alert } from "@/components/ds/Feedback";
import { Icon, type IconName } from "@/components/ds/Icon";
import { InputField } from "@/components/ds/InputField";
import { Tooltip } from "@/components/ds/Tooltip";
import { Txt } from "@/components/ds/Txt";
import { useAuthMascot } from "@/components/login/AuthShell";
import { PaymentInstructionCard } from "@/components/booking-form/PaymentInstruction";
import { EMPTY, PackageModal, type Draft } from "@/components/packages/PackageModal";
import { SetupHeading, SetupProgress } from "./SetupShell";

// Workspace ready (ORGANIZATION-SETUP-PLAN US-OS5 · Figma OS-4, OS-4b tooltip, OS-4c bank modal, OS-4d package modal,
// OS-4e both added; mobile M-OS-4, M-OS-4c bottom sheet). FormModal and PackageModal become bottom sheets on phones.
// Mascot: success (+ giggle) on arrival, then happy.

const EMPTY_PAYMENT: PaymentInstruction = { receiptName: "", accountNumber: "", accountName: "" };

export function ReadyStep({ workspaceName, demoEnds }: { workspaceName: string; demoEnds: ISODate }) {
  const [arrived, setArrived] = useState(true);
  const mascot = useAuthMascot(arrived ? "success" : "happy");
  useEffect(() => {
    mascot.current?.react("giggle");
    const t = setTimeout(() => setArrived(false), 2400);
    return () => clearTimeout(t);
  }, [mascot]);

  const [bank, setBank] = useState<PaymentInstruction | null>(null);
  const [bankOpen, setBankOpen] = useState(false);
  const [packages, setPackages] = useState<string[]>([]);
  const [pkgDraft, setPkgDraft] = useState<Draft | null>(null);

  return (
    <div className="flex flex-col gap-section">
      <SetupProgress step="Done" right="" value={1} />
      <div className="motion-enter flex flex-col gap-section">
        <SetupHeading title={`${workspaceName} is ready`}>
          <span className="inline-flex items-center gap-micro">
            Your 3-month demo runs until {formatDemoDate(demoEnds)}
            <Tooltip
              variant="popover"
              tappable
              content={
                <span className="flex text-body text-text-primary">
                  When the demo ends, your workspace becomes view only. Everyone can still see bookings and invoices but can’t change them. Contact the CIR admin to renew your subscription
                </span>
              }
            >
              <button type="button" aria-label="What happens when the demo ends" className="flex cursor-help rounded-pill text-text-tertiary outline-none hover:text-text-secondary focus-visible:shadow-focus-ring">
                <Icon name="info" className="size-icon-sm" />
              </button>
            </Tooltip>
          </span>
        </SetupHeading>

        <section aria-labelledby="ready-checklist" className="flex flex-col gap-control">
          <h2 id="ready-checklist" className="text-body-strong text-text-primary">
            <Txt>Before your first invoice</Txt>
          </h2>
          <ul className="flex flex-col gap-compact">
            <ChecklistRow
              icon="wallet"
              title="Add your bank account"
              todo="Printed on invoices so clients know where to pay"
              done={bank ? `${bank.receiptName} · ${bank.accountNumber}` : null}
              onOpen={() => setBankOpen(true)}
            />
            <ChecklistRow
              icon="package"
              title="Add your packages"
              todo="The services you sell, picked on every booking"
              done={packages.length ? `${packages.length} ${packages.length === 1 ? "package" : "packages"} · ${packages.join(", ")}` : null}
              onOpen={() => setPkgDraft({ ...EMPTY })}
            />
          </ul>
        </section>

        <div className="flex">
          <ButtonLink
            href="/welcome"
            size="lg"
            className="max-tablet:flex-1"
            onClick={() => {
              // Finished: the next visit to /get-started starts a new setup, not this Ready screen.
              try {
                sessionStorage.removeItem(SETUP_DRAFT);
              } catch {}
            }}
          >
            Open CIR
          </ButtonLink>
        </div>
      </div>

      <BankAccountModal open={bankOpen} value={bank ?? EMPTY_PAYMENT} onClose={() => setBankOpen(false)} onSaved={(p) => (setBank(p), setBankOpen(false))} />
      <PackageModal
        draft={pkgDraft}
        onClose={() => setPkgDraft(null)}
        onSaved={(_msg, pkg: PackageRow) => {
          setPackages((l) => [...l, pkg.name]);
          setPkgDraft(null);
        }}
      />
    </div>
  );
}

/** Checklist row (Figma OS-4 / OS-4e): icon tile · title + one line · "Add" or ✓ Added + Edit. */
function ChecklistRow({ icon, title, todo, done, onOpen }: { icon: IconName; title: string; todo: string; done: string | null; onOpen: () => void }) {
  return (
    <li className="flex items-center gap-control rounded-card border border-border-default bg-surface-default px-base py-control">
      <span className="flex size-32 shrink-0 items-center justify-center rounded-control bg-surface-accent text-text-accent">
        <Icon name={icon} className="size-icon-sm" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-body-strong text-text-primary">
          <Txt>{title}</Txt>
        </span>
        <span className="truncate text-caption text-text-secondary">{done ?? todo}</span>
      </div>
      {done ? (
        <>
          <span className="motion-enter flex items-center gap-micro text-caption text-status-positive">
            <Icon name="circle-check" className="size-icon-sm" />
            <span className="text-text-secondary">Added</span>
          </span>
          {/* Packages are a list: the action adds another one. The bank account is one value: Edit reopens it. */}
          <Button variant="ghost" onClick={onOpen} aria-label={icon === "package" ? "Add another package" : `Edit: ${title}`}>
            {icon === "package" ? "Add" : "Edit"}
          </Button>
        </>
      ) : (
        <Button variant="secondary" icon="plus" onClick={onOpen} aria-label={title}>
          Add
        </Button>
      )}
    </li>
  );
}

/** "Bank account" (Figma OS-4c / M-OS-4c): the payment instruction fields + a live card preview. Saves the workspace's
 *  default payment instruction, which prefills every new booking. */
function BankAccountModal({ open, value, onClose, onSaved }: { open: boolean; value: PaymentInstruction; onClose: () => void; onSaved: (p: PaymentInstruction) => void }) {
  const [draft, setDraft] = useState(value);
  const [errors, setErrors] = useState<PaymentErrors>({});
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDraft(value);
      setErrors({});
      setTried(false);
      setFailed(false);
    }
  }
  const set = (k: keyof PaymentInstruction, v: string) => {
    const next = { ...draft, [k]: v };
    setDraft(next);
    if (tried) setErrors(validatePayment(next));
  };
  const save = async () => {
    if (saving) return;
    const e = validatePayment(draft);
    setTried(true);
    setErrors(e);
    if (Object.keys(e).length) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[role=dialog] [aria-invalid='true']")?.focus());
      return;
    }
    setSaving(true);
    try {
      const r = await saveDefaultPayment(cleanPayment(draft));
      setFailed(false);
      if (r.ok) onSaved(r.payment);
      else setErrors(r.errors);
    } catch (err) {
      if (!(err instanceof NetworkError)) throw err;
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  const preview = cleanPayment(draft);
  return (
    <FormModal
      open={open}
      locked={saving}
      onClose={onClose}
      title="Bank account"
      onSubmit={save}
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {saving ? "Saving…" : failed ? "Try again" : "Save"}
          </Button>
        </>
      }
    >
      {failed && (
        <Alert tone="danger" title="Couldn’t save the bank account" className="motion-notice">
          Check your connection and try again. Your details are still here.
        </Alert>
      )}
      <InputField label="Payment receipt name" required placeholder={PAYMENT_HELPER.receiptName} value={draft.receiptName} onChange={(e) => set("receiptName", e.target.value)} error={errors.receiptName} helper={PAYMENT_HELPER.receiptName} />
      <InputField label="Account number" required inputMode="numeric" placeholder="e.g. 1234567890" value={draft.accountNumber} onChange={(e) => set("accountNumber", maskAccountNumber(e.target.value))} error={errors.accountNumber} helper={PAYMENT_HELPER.accountNumber} />
      <InputField label="Account name" required placeholder={PAYMENT_HELPER.accountName} value={draft.accountName} onChange={(e) => set("accountName", e.target.value)} error={errors.accountName} helper={PAYMENT_HELPER.accountName} />
      {preview.receiptName && preview.accountNumber && preview.accountName && (
        <div className="flex flex-col gap-micro">
          <span className="text-ui-field-label text-text-secondary">
            <Txt>Invoices will show</Txt>
          </span>
          <PaymentInstructionCard value={preview} />
        </div>
      )}
    </FormModal>
  );
}
