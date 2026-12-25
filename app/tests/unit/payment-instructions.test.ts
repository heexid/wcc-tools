import { beforeEach, describe, expect, it } from "vitest";
import * as repo from "@/lib/data/repo";
import { getDb, loadFixture, resetDb } from "@/lib/data/store";
import type { BookingInput } from "@/lib/data/repo";
import { bookingSchema, emptyBooking } from "@/lib/booking/form";
import { paymentView } from "@/components/booking-form/PaymentInstruction";

// Payment instructions library (migration 023, PAYMENT-INSTRUCTIONS-PLAN): the mock follows the SQL rules.
beforeEach(() => {
  resetDb();
  loadFixture("seed");
});

const booking = (over: Partial<BookingInput> = {}): BookingInput => ({
  clientName: "Rina Library",
  clientPhone: "0812 3456 7890",
  packageId: "pkg_silver",
  paymentInstructionId: "pi_mandiri",
  bookingDate: "2026-12-20",
  items: [],
  crewIds: [],
  terms: "",
  ...over,
});
const saved = async (over: Partial<BookingInput> = {}) => {
  const r = await repo.saveBooking(booking(over));
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.booking;
};
const mandiri = { receiptName: "Bank Mandiri", accountNumber: "1370012345678", accountName: "bs.moment Studio" };

describe("library", () => {
  it("lists every instruction, the On ones, and searches bank / number / name", async () => {
    expect((await repo.listPaymentInstructions()).map((p) => p.id)).toEqual(["pi_bca", "pi_bni", "pi_mandiri"]);
    expect((await repo.listPaymentInstructions({ tab: "active" })).map((p) => p.id)).toEqual(["pi_bca", "pi_mandiri"]);
    expect((await repo.listPaymentInstructions({ search: " 0298 " })).map((p) => p.id)).toEqual(["pi_bni"]);
    expect((await repo.listPaymentInstructions({ search: "budi" })).map((p) => p.id)).toEqual(["pi_bni"]);
  });

  it("creates trimmed; every field checked; a bank + number already On is a duplicate, an Off twin is not", async () => {
    const r = await repo.savePaymentInstruction({ receiptName: " Bank Jago ", accountNumber: "100200300", accountName: " Ops " });
    expect(r.ok && r.instruction).toMatchObject({ receiptName: "Bank Jago", accountName: "Ops", isActive: true, bookings: 0 });
    expect(await repo.savePaymentInstruction({ receiptName: "", accountNumber: "12a", accountName: "" })).toEqual({ ok: false, errors: { receiptName: "invalid", accountNumber: "invalid", accountName: "invalid" } });
    expect(await repo.savePaymentInstruction({ receiptName: "bank bca", accountNumber: "1234567890", accountName: "Other" })).toEqual({ ok: false, errors: { accountNumber: "duplicate" } });
    expect((await repo.savePaymentInstruction({ receiptName: "Bank BNI", accountNumber: "0298765432", accountName: "Budi Santoso" })).ok).toBe(true);
    expect(await repo.setPaymentInstructionActive("pi_bni", true)).toEqual({ ok: false, error: "duplicate" });
  });

  it("never deletes: Off only hides it, and On again", async () => {
    expect("deletePaymentInstruction" in repo).toBe(false);
    const off = await repo.setPaymentInstructionActive("pi_mandiri", false);
    expect(off.ok && off.instruction.isActive).toBe(false);
    expect(getDb().paymentInstructions).toHaveLength(3);
    expect((await repo.setPaymentInstructionActive("pi_mandiri", true)).ok).toBe(true);
  });

  it("an edit reaches bookings without an invoice; invoiced and canceled ones keep their details (D7)", async () => {
    const draft = await saved({ clientName: "Draft One" });
    const invoiced = await saved({ clientName: "Invoiced One" });
    await repo.createInvoice({ bookingId: invoiced.id, type: "full" });
    const canceled = await saved({ clientName: "Canceled One" });
    await repo.cancelBooking(canceled.id, "");
    const row = (await repo.listPaymentInstructions()).find((p) => p.id === "pi_mandiri")!;
    expect([row.bookings, row.pendingBookings]).toEqual([3, 1]);

    const r = await repo.savePaymentInstruction({ id: "pi_mandiri", ...mandiri, accountNumber: "1370099999999" });
    expect(r.ok && r.updatedBookings).toBe(1);
    const byId = (id: string) => getDb().bookings.find((b) => b.id === id)!.paymentInstruction.accountNumber;
    expect([byId(draft.id), byId(invoiced.id), byId(canceled.id)]).toEqual(["1370099999999", "1370012345678", "1370012345678"]);
    expect(getDb().invoices.find((i) => i.bookingId === invoiced.id)!.snapshot.booking.paymentInstruction.accountNumber).toBe("1370012345678");
  });
});

describe("booking picks one", () => {
  it("a new booking must pick one; an Off one can't be picked; the details come from the library", async () => {
    expect(await repo.saveBooking(booking({ paymentInstructionId: null }))).toMatchObject({ ok: false, errors: { paymentInstructionId: "required" } });
    expect(await repo.saveBooking(booking({ paymentInstructionId: "pi_bni" }))).toMatchObject({ ok: false, errors: { paymentInstructionId: "inactive" } });
    const b = await saved();
    expect([b.paymentInstructionId, b.paymentInstruction]).toEqual(["pi_mandiri", mandiri]);
  });

  it("an edit keeps its details (also an Off instruction), re-picks, and refreshes only on Use latest", async () => {
    const b = await saved();
    await repo.createInvoice({ bookingId: b.id, type: "dp", dp: { method: "percentage", value: 10 } });
    await repo.savePaymentInstruction({ id: "pi_mandiri", ...mandiri, accountName: "New Name" });
    await repo.setPaymentInstructionActive("pi_mandiri", false);
    const edit = (over: Partial<BookingInput>) => repo.saveBooking(booking({ id: b.id, ...over }));

    const kept = await edit({ paymentInstructionId: null });
    expect(kept.ok && kept.booking.paymentInstruction.accountName).toBe("bs.moment Studio");
    const same = await edit({ paymentInstructionId: "pi_mandiri" });
    expect(same.ok && same.booking.paymentInstruction.accountName).toBe("bs.moment Studio");
    const latest = await edit({ paymentInstructionId: "pi_mandiri", refreshPayment: true });
    expect(latest.ok && latest.booking.paymentInstruction.accountName).toBe("New Name");
    const other = await edit({ paymentInstructionId: "pi_bca" });
    expect(other.ok && other.booking.paymentInstructionId).toBe("pi_bca");
    expect(await edit({ paymentInstructionId: "pi_mandiri" })).toMatchObject({ ok: false, errors: { paymentInstructionId: "inactive" } });
  });

  it("the Ready step adds its account to the library", async () => {
    await repo.saveDefaultPayment({ receiptName: "Bank Ready", accountNumber: "5550001", accountName: "Studio" });
    expect(getDb().paymentInstructions.find((p) => p.receiptName === "Bank Ready")?.isActive).toBe(true);
    await repo.saveDefaultPayment({ receiptName: "bank ready", accountNumber: "5550001", accountName: "Renamed" });
    expect(getDb().paymentInstructions.filter((p) => p.accountNumber === "5550001").map((p) => p.accountName)).toEqual(["Renamed"]);
  });
});

describe("form model and card", () => {
  it("a new booking can't pass the form without a pick; an edit may keep its details", () => {
    const v = { ...emptyBooking("", "2026-12-20"), clientName: "Rina", clientPhone: "081234567890", packageId: "pkg_silver" };
    const r = bookingSchema.safeParse(v);
    expect(r.success ? [] : r.error.issues.map((i) => i.message)).toEqual(["Choose a payment instruction"]);
    expect(bookingSchema.safeParse({ ...v, paymentKept: true }).success).toBe(true);
    expect(bookingSchema.safeParse({ ...v, paymentInstructionId: "pi_bca" }).success).toBe(true);
  });

  it("card tags: Off, Not in library, Updated in library", async () => {
    const rows = await repo.listPaymentInstructions();
    const snap = { ...mandiri };
    expect(paymentView({ selectedId: "", refresh: false, saved: null, instructions: rows })).toMatchObject({ value: null, tag: undefined });
    expect(paymentView({ selectedId: "pi_bni", refresh: false, saved: { id: "pi_bni", snapshot: rows[1] }, instructions: rows }).tag).toBe("off");
    expect(paymentView({ selectedId: "", refresh: false, saved: { id: null, snapshot: snap }, instructions: rows }).tag).toBe("not-in-library");
    const updated = paymentView({ selectedId: "pi_mandiri", refresh: false, saved: { id: "pi_mandiri", snapshot: { ...snap, accountName: "Old" } }, instructions: rows });
    expect([updated.tag, updated.value?.accountName]).toEqual(["updated", "Old"]);
    expect(paymentView({ selectedId: "pi_mandiri", refresh: true, saved: { id: "pi_mandiri", snapshot: { ...snap, accountName: "Old" } }, instructions: rows }).value?.accountName).toBe("bs.moment Studio");
  });
});
