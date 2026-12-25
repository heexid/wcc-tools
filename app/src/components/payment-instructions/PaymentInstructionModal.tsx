"use client";

import { useState } from "react";
import { Alert } from "@/components/ds/Feedback";
import { Button } from "@/components/ds/Button";
import { FormModal } from "@/components/ds/Dialog";
import { InputField } from "@/components/ds/InputField";
import { Txt } from "@/components/ds/Txt";
import { maskAccountNumber, PAYMENT_HELPER, PAYMENT_MSG, validatePayment } from "@/lib/booking/payment";
import { NetworkError, savePaymentInstruction, type PaymentInstructionErrors } from "@/lib/data/repo";
import type { PaymentInstruction, PaymentInstructionRow } from "@/lib/data/types";

// New / Edit payment instruction (Figma Payment Instructions P02–P05; a bottom sheet on mobile, like Packages).
// "Bank account" heading + the three required fields; Edit adds the "Used in n bookings" note (P03): bookings without an
// invoice take the new details, the ones with an invoice keep theirs (decision D7).

export type PaymentDraft = PaymentInstruction & { id?: string; bookings: number; pendingBookings: number };
export const EMPTY_PAYMENT: PaymentDraft = { receiptName: "", accountNumber: "", accountName: "", bookings: 0, pendingBookings: 0 };

const DUPLICATE = "This account is already in the list";
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Field messages: the form's own check first (as Bookings I2e), then the server's (duplicate). */
function errorText(e: PaymentInstructionErrors): Partial<Record<keyof PaymentInstruction, string>> {
  return {
    receiptName: e.receiptName ? PAYMENT_MSG.receiptName : undefined,
    accountNumber: e.accountNumber === "duplicate" ? DUPLICATE : e.accountNumber ? PAYMENT_MSG.accountNumber : undefined,
    accountName: e.accountName ? PAYMENT_MSG.accountName : undefined,
  };
}

export function PaymentInstructionModal({
  draft,
  onClose,
  onSaved,
}: {
  draft: PaymentDraft | null;
  onClose: () => void;
  onSaved: (msg: string, row: PaymentInstructionRow) => void;
}) {
  const [form, setForm] = useState<PaymentDraft>(draft ?? EMPTY_PAYMENT);
  const [errors, setErrors] = useState<PaymentInstructionErrors>({});
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const editing = !!form.id;
  const msg = errorText(errors);
  const kept = form.bookings - form.pendingBookings;

  const set = (k: keyof PaymentInstruction, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined }));
  };
  const focusError = () => requestAnimationFrame(() => document.querySelector<HTMLElement>("[role=dialog] [aria-invalid=true]")?.focus());

  const submit = async () => {
    if (saving) return;
    const local = validatePayment(form);
    if (Object.keys(local).length) {
      setErrors(Object.fromEntries(Object.keys(local).map((k) => [k, "invalid"])) as PaymentInstructionErrors);
      return focusError();
    }
    setSaving(true);
    try {
      const r = await savePaymentInstruction({ id: form.id, receiptName: form.receiptName, accountNumber: form.accountNumber, accountName: form.accountName });
      setFailed(false);
      if (!r.ok) {
        setErrors(r.errors);
        return focusError();
      }
      const moved = r.updatedBookings ? ` · ${plural(r.updatedBookings, "booking")} updated` : "";
      onSaved(editing ? `Payment instruction saved${moved}` : "Payment instruction created", r.instruction);
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      setFailed(true); // entries kept, primary becomes "Try again" (as Package 06)
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal
      open={!!draft}
      locked={saving}
      onClose={onClose}
      title={editing ? "Edit payment instruction" : "New payment instruction"}
      onSubmit={submit}
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {saving ? "Saving…" : failed ? "Try again" : editing ? "Save" : "Create"}
          </Button>
        </>
      }
    >
      {failed && (
        <Alert tone="danger" title="Couldn’t save the payment instruction" className="motion-notice">
          Check your connection and try again. Your changes are still here.
        </Alert>
      )}
      <h3 className="flex text-heading-section text-text-primary">
        <Txt>Bank account</Txt>
      </h3>
      <InputField label="Payment receipt name" required placeholder={PAYMENT_HELPER.receiptName} value={form.receiptName} onChange={(e) => set("receiptName", e.target.value)} error={msg.receiptName} helper={PAYMENT_HELPER.receiptName} />
      <InputField label="Account number" required inputMode="numeric" placeholder="e.g. 1234567890" value={form.accountNumber} onChange={(e) => set("accountNumber", maskAccountNumber(e.target.value))} error={msg.accountNumber} helper={PAYMENT_HELPER.accountNumber} />
      <InputField label="Account name" required placeholder={PAYMENT_HELPER.accountName} value={form.accountName} onChange={(e) => set("accountName", e.target.value)} error={msg.accountName} helper={PAYMENT_HELPER.accountName} />
      {editing && form.bookings > 0 && (
        <Alert tone="info" title={`Used in ${plural(form.bookings, "booking")}`}>
          {form.pendingBookings > 0 && `The ${plural(form.pendingBookings, "booking")} without an invoice will use the new details. `}
          {kept > 0 && `The ${plural(kept, "booking")} that already ${kept === 1 ? "has" : "have"} an invoice keep the old ones, and issued invoices never change.`}
          {kept === 0 && "Issued invoices never change."}
        </Alert>
      )}
    </FormModal>
  );
}
