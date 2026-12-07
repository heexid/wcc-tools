"use client";

// Invoice PDF download (PRD US-10, INTERACTIONS 2.14 / 4.2 / 4.6 / 4.12). The PDF is rendered in the browser on every
// download, from the invoice snapshot only, and never stored (decided 2026-12-07): the snapshot in the database is the
// record. Every figure, the booking details and the business block are as issued, so a later business change never
// alters an issued invoice (invoices from before migration 022 print today's business). react-pdf is loaded on first
// use so it stays out of the page bundles.
import { createElement } from "react";
import { getInvoiceSnapshot } from "@/lib/data/repo";
import type { InvoiceSnapshot } from "@/lib/data/types";

export async function renderInvoicePdf(snapshot: InvoiceSnapshot): Promise<Blob> {
  const [{ pdf }, { InvoiceDocument, registerInvoiceFonts }] = await Promise.all([import("@react-pdf/renderer"), import("@/components/pdf/InvoiceDocument")]);
  registerInvoiceFonts(window.location.origin);
  return pdf(createElement(InvoiceDocument, { snapshot, measure: browserMeasure() }) as never).toBlob();
}

/** Text widths in the app's own Inter 3.19 (same design as the PDF's static weights), for greedy wrapping. */
function browserMeasure() {
  const ctx = document.createElement("canvas").getContext("2d")!;
  const family = getComputedStyle(document.body).fontFamily;
  return (str: string, style: { fontSize: number; fontWeight: number }) => {
    ctx.font = `${style.fontWeight} ${style.fontSize}px ${family}`;
    return ctx.measureText(str).width;
  };
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Generates and downloads one invoice's PDF. Throws on failure (the caller shows the 37 dialog). */
export async function downloadInvoicePdf(invoiceId: string): Promise<string> {
  const { blob, name } = await invoicePdf(invoiceId);
  save(blob, name);
  return name;
}

async function invoicePdf(invoiceId: string): Promise<{ blob: Blob; name: string }> {
  const snapshot = await getInvoiceSnapshot(invoiceId); // op "generatePdf" — ?fail=generatePdf makes it fail once
  const blob = await renderInvoicePdf(snapshot);
  const { invoiceFileName } = await import("@/components/pdf/InvoiceDocument");
  return { blob, name: invoiceFileName(snapshot) };
}

/**
 * Mobile "Share PDF…" (Figma M07, DS Mobile rules › Share natively): hands the PDF file to the OS share sheet (WhatsApp,
 * email, files…) through the Web Share API. Where files can't be shared (desktop browsers, older WebViews) it falls back
 * to a normal download. Resolves "shared" | "downloaded" | "dismissed" (the person closed the share sheet).
 */
export async function shareInvoicePdf(invoiceId: string, title: string, onReady?: () => void): Promise<"shared" | "downloaded" | "dismissed"> {
  const { blob, name } = await invoicePdf(invoiceId);
  onReady?.();
  const file = new File([blob], name, { type: "application/pdf" });
  if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "dismissed";
      throw e;
    }
  }
  save(blob, name);
  return "downloaded";
}
