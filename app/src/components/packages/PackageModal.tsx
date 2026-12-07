"use client";

import { useState } from "react";
import { Alert } from "@/components/ds/Feedback";
import { Button } from "@/components/ds/Button";
import { FormModal } from "@/components/ds/Dialog";
import { InputField } from "@/components/ds/InputField";
import { TextArea } from "@/components/ds/TextArea";
import { NetworkError, savePackage, type PackageErrors, type PackageRow } from "@/lib/data/repo";
import { formatIDR } from "@/lib/format";

// New / Edit package modal (Figma Package Lib 03–06; a bottom sheet on mobile, MP3–MP5). Shared by the Package library
// and Organization Setup's Ready checklist ("Add your packages", OS-4d).

export type Draft = { id?: string; name: string; price: number | null; summary?: string; description: string; bookings: number };
export const EMPTY: Draft = { name: "", price: null, description: "", bookings: 0 };

function errorText(e: PackageErrors, name: string) {
  return {
    name: e.name === "duplicate" ? `A package named “${name.trim()}” already exists. Use a different name.` : e.name === "required" ? "Enter a package name." : undefined,
    price: e.price ? "Enter a price — whole Rupiah, 0 or more." : undefined,
    description: e.description ? "Max 1000 characters" : undefined,
  };
}

export function PackageModal({ draft, onClose, onSaved, onArchive }: { draft: Draft | null; onClose: () => void; onSaved: (msg: string, pkg: PackageRow) => void; onArchive?: (d: Draft) => void }) {
  const [form, setForm] = useState<Draft>(draft ?? EMPTY);
  const [errors, setErrors] = useState<PackageErrors>({});
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const editing = !!form.id;
  const msg = errorText(errors, form.name);

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const r = await savePackage({ id: form.id, name: form.name, price: form.price, summary: form.summary, description: form.description });
      setFailed(false);
      if (!r.ok) {
        setErrors(r.errors);
        requestAnimationFrame(() => document.querySelector<HTMLElement>("[role=dialog] [aria-invalid=true]")?.focus());
        return;
      }
      onSaved(editing ? "Package saved" : "Package created", r.package);
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      setFailed(true); // entries kept, primary becomes "Try again" (Package 06)
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal
      open={!!draft}
      locked={saving}
      onClose={onClose}
      title={editing ? "Edit package" : "New package"}
      onSubmit={submit}
      footerStart={
        editing && onArchive ? (
          <Button variant="ghost" disabled={saving} onClick={() => onArchive(form)}>
            Archive
          </Button>
        ) : undefined
      }
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {saving ? "Saving…" : failed ? "Try again" : editing ? "Save package" : "Create package"}
          </Button>
        </>
      }
    >
      {failed && (
        <Alert tone="danger" title="Couldn’t save the package" className="motion-notice">
          Check your connection and try again. Your changes are still here.
        </Alert>
      )}
      <InputField
        label="Package name"
        required
        placeholder="e.g. Gold Package"
        value={form.name}
        error={msg.name}
        onChange={(e) => (setForm((f) => ({ ...f, name: e.target.value })), errors.name && setErrors((x) => ({ ...x, name: undefined })))}
      />
      <InputField
        label="Price"
        required
        inputMode="numeric"
        placeholder="Rp 0"
        value={form.price === null ? "" : formatIDR(form.price)}
        helper="Whole Rupiah, ≥ 0. Existing bookings keep their snapshot price."
        error={msg.price}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "");
          setForm((f) => ({ ...f, price: digits ? Math.min(Number(digits), Number.MAX_SAFE_INTEGER) : null }));
          if (errors.price) setErrors((x) => ({ ...x, price: undefined }));
        }}
      />
      <TextArea
        label="Description"
        maxLength={1000}
        pasteOverflow="cut"
        placeholder="What the package includes, e.g. coverage hours, crew, deliverables"
        helper="Shown in the package picker and on the booking"
        value={form.description}
        error={msg.description}
        onValueChange={(v) => setForm((f) => ({ ...f, description: v }))}
      />
      {editing && form.bookings > 0 && (
        <Alert tone="info" title={`Used in ${form.bookings} bookings`}>
          Changing the price only applies to new bookings or when a booking re-selects this package.
        </Alert>
      )}
    </FormModal>
  );
}
