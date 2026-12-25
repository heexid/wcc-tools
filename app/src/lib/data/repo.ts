// Mock data layer — same contracts as the planned Supabase RPCs (PLAN §2): save_booking,
// create_invoice, cancel_booking, plus reads. Every PRD §2.4 business rule is enforced here,
// independently of the UI. All functions are async (simulated latency) and can be made to fail
// once via failNext() to drive the error screens (Package 06, Bookings 23, 37).
import { announceAccountChange, expectAccountChange } from "./account-watch";
import { EVENT_START_RE, LIMITS, bookingTotal, validateInvoice, validateTotalAgainstPaid, type DpMethod, type InvoiceError, type InvoiceType } from "@/lib/booking/calc";
import { cleanBusiness, validateBusiness, type BusinessErrors } from "@/lib/booking/business";
import { cleanPayment, validatePayment } from "@/lib/booking/payment";
import { now } from "@/lib/clock";
import { addDays, isoToLocalDate, normalizePhone, parseISODate, type ISODate } from "@/lib/format";
import { buildInvoice, invoicesOf, nextNumber, recompute } from "./ledger";
import { NetworkError, newPasswordRules, passwordRules, type Catalog } from "./shared";
import { getDb, transaction } from "./store";
import { invalidateAll } from "./cache";
import type { Booking, BookingStatus, Business, Crew, Db, Invoice, Package, PaymentInstruction, PaymentInstructionItem, PaymentInstructionRow, Person, Profile } from "./types";
import { CREW_LOGINS } from "./seed";
import { cleanEmail, demoEnds, firstName, validateSetup, type SetupInput } from "@/lib/setup/rules";

// ── Dev controls ───────────────────────────────────────────────────────────────────
// Compile-time flag (next.config.ts sets it). Kept as a per-module const on purpose: Next inlines the
// literal and the bundler drops the guarded branch; an imported flag is not folded across modules.
const DEV_TOOLS = process.env.NEXT_PUBLIC_DEV_TOOLS === "1";
type Op = "savePackage" | "saveBooking" | "createInvoice" | "cancelBooking" | "generatePdf" | "login" | "updateProfile" | "updateBusiness" | "changePassword" | "requestPasswordReset" | "resetPassword" | "checkEmail" | "createWorkspace" | "acceptInvite" | "saveDefaultPayment" | "savePaymentInstruction";
const failing = new Set<Op>();
let latencyMs = DEV_TOOLS ? Number(process.env.NEXT_PUBLIC_LATENCY ?? 0) : 0;
/** Next call of `op` throws a NetworkError (Package 06, Bookings 23 / 37). */
export const failNext = (op: Op) => failing.add(op);
export const setLatency = (ms: number) => (latencyMs = ms);

// Browser dev hooks (read once per page load): ?latency=1500 holds loading states on screen (Login P3,
// Bookings 22); ?fail=login makes the next call of that op fail (Login E6, Package 06, Bookings 23 / 37).
if (DEV_TOOLS && typeof window !== "undefined") {
  const p = new URLSearchParams(window.location.search);
  if (p.get("latency")) latencyMs = Number(p.get("latency"));
  for (const op of p.getAll("fail")) failing.add(op as Op);
}

export { NetworkError, newPasswordRules, nextInvoiceTypes, passwordRules } from "./shared";

async function call<T>(op: Op | null, fn: () => T): Promise<T> {
  if (latencyMs) await new Promise((r) => setTimeout(r, latencyMs));
  if (op && failing.delete(op)) throw new NetworkError(op);
  return fn();
}

/** Who performs a write — stored as text so records keep the name they were created with (US-13). */
const ACTOR = () => getDb().profile.displayName;
const today = (): ISODate => isoToLocalDate(now().toISOString());
const year = () => Number(today().slice(0, 4));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

// ── Auth & profile (mock: one admin; PRD §4.3, US-13) ───────────────────────────────
const SESSION = "proto:session";
const LAST_EMAIL = "proto:lastEmail";
/** Email of the last successful login — prefilled after a session expires (Login E4). */
export function lastEmail(): string {
  try {
    return localStorage.getItem(LAST_EMAIL) ?? "";
  } catch {
    return "";
  }
}
export async function login(email: string, password: string) {
  invalidateAll(); // another account's cached reads must not show
  return call("login", () => {
    if (!email.trim() || !password) return { ok: false as const, error: "required" as const };
    const d = getDb();
    if (email.trim().toLowerCase() !== d.profile.email || password !== d.password) return { ok: false as const, error: "invalid_credentials" as const };
    try {
      localStorage.setItem(SESSION, "1");
      localStorage.setItem(LAST_EMAIL, d.profile.email);
    } catch {}
    return { ok: true as const };
  });
}
/** The signed-in account in this browser, whichever tab signed in (null = signed out). */
export function accountId(): string | null {
  return hasSession() ? getDb().profile.id : null;
}
export async function logout() {
  expectAccountChange();
  invalidateAll();
  return call(null, () => {
    try {
      localStorage.removeItem(SESSION);
    } catch {}
    announceAccountChange();
  });
}
export function hasSession(): boolean {
  try {
    return localStorage.getItem(SESSION) === "1";
  } catch {
    return false;
  }
}
export async function getProfile(): Promise<Profile> {
  return call(null, () => clone(getDb().profile));
}
/** Booking form catalog: sync in the mock (the form opens at once), async in Supabase (form waits). */
export function peekCatalog(): Catalog | null {
  const d = getDb();
  return { packages: d.packages, crew: d.crew, terms: d.settings.defaultTerms, paymentInstructions: d.paymentInstructions.map((p) => piRow(d, p)) };
}
export async function loadCatalog(): Promise<Catalog> {
  return call(null, () => peekCatalog()!);
}
/** The Bookings dashboard's filters and avatars: packages + crew only (no workspace defaults, no logo signing). */
export async function loadFilterCatalog(): Promise<Pick<Catalog, "packages" | "crew">> {
  return call(null, () => {
    const d = getDb();
    return { packages: d.packages, crew: d.crew };
  });
}
/** Sync read of the signed-in profile for the header and role checks (null = not loaded / signed out). */
export function peekProfile(): Profile | null {
  return getDb().profile;
}
export async function updateDisplayName(name: string) {
  return call("updateProfile", () => {
    const n = name.trim();
    if (n.length < LIMITS.displayNameMin || n.length > LIMITS.displayNameMax) return { ok: false as const, error: "length" as const };
    transaction((d) => {
      d.profile.displayName = n;
      for (const c of d.crew) if (c.userId === d.profile.id) c.name = n; // the crew entry follows (migration 014)
    });
    return { ok: true as const, profile: clone(getDb().profile) };
  });
}
export async function changePassword(a: { current: string; next: string; confirm: string }) {
  return call("changePassword", () => {
    const errors: Partial<Record<"current" | "next" | "confirm", string>> = {};
    if (a.current !== getDb().password) errors.current = "incorrect";
    const r = passwordRules(a.current, a.next);
    if (!r.length || !r.letterAndNumber || !r.differs) errors.next = "rules";
    if (a.next !== a.confirm) errors.confirm = "mismatch";
    if (Object.keys(errors).length) return { ok: false as const, errors };
    transaction((d) => {
      d.password = a.next;
      d.profile.passwordChangedAt = today();
    });
    return { ok: true as const };
  });
}

// ── Password reset (PASSWORD-RESET-PLAN US-PW1 / US-PW2) ───────────────────────────────
// The mock sends no email. Every address gets the same answer (no account enumeration), like Supabase's
// resetPasswordForEmail. The mock's email link is /auth/confirm?token_hash=mock&type=recovery → /reset-password?token=mock.
export async function requestPasswordReset(email: string): Promise<{ ok: true }> {
  void email;
  return call("requestPasswordReset", () => ({ ok: true as const }));
}

export type ResetPasswordErrors = Partial<{ next: "rules" | "same"; confirm: "mismatch" }>;
export type ResetPasswordResult = { ok: true } | { ok: false; expired: true } | { ok: false; errors: ResetPasswordErrors };

/** Sets the new password from a reset link, then signs out everywhere (the user logs in again with it). */
export async function resetPassword(a: { next: string; confirm: string }): Promise<ResetPasswordResult> {
  return call("resetPassword", () => {
    const errors: ResetPasswordErrors = {};
    const r = newPasswordRules(a.next);
    if (!r.length || !r.letterAndNumber) errors.next = "rules";
    else if (a.next === getDb().password) errors.next = "same";
    if (a.next !== a.confirm) errors.confirm = "mismatch";
    if (Object.keys(errors).length) return { ok: false as const, errors };
    transaction((d) => {
      d.password = a.next;
      d.profile.passwordChangedAt = today();
    });
    try {
      localStorage.removeItem(SESSION);
    } catch {}
    return { ok: true as const };
  });
}

// ── Organization Setup (ORGANIZATION-SETUP-PLAN) ─────────────────────────────────────
// Mock: the browser's one workspace is replaced by the new one (bookings, invoices, packages and crew start empty) and
// its admin is signed in. /dev/reset brings the demo data back. Taken emails: the seeded admin's. Invite links:
// /invite?token=mock is open (rina@kirana.test, crew), anything else counts as already used.
const TAKEN = () => [getDb().profile.email, "bs-moment@email.com"];

/** Account step "Continue": is the email free for a new account? (One email = one workspace.) */
export async function checkEmail(email: string): Promise<{ available: boolean }> {
  return call("checkEmail", () => ({ available: !TAKEN().includes(cleanEmail(email)) }));
}

export type CreateWorkspaceCode = "email_taken" | "invite_taken" | "invalid" | "rate_limited";
export type CreateWorkspaceResult = { ok: true; workspaceName: string; demoEnds: ISODate; firstName: string; signedIn: boolean } | { ok: false; code: CreateWorkspaceCode };

/** Team step "Create workspace" / "Skip for now": the workspace, its admin (signed in here) and the invites. */
export async function createWorkspace(input: SetupInput & { website?: string }): Promise<CreateWorkspaceResult> {
  invalidateAll();
  return call("createWorkspace", () => {
    if (input.website || validateSetup(input).length) return { ok: false as const, code: "invalid" as const };
    if (TAKEN().includes(cleanEmail(input.account.email))) return { ok: false as const, code: "email_taken" as const };
    if (input.invites.some((i) => TAKEN().includes(cleanEmail(i.email)))) return { ok: false as const, code: "invite_taken" as const };
    const start = today();
    const name = input.account.name.trim();
    const email = cleanEmail(input.account.email);
    transaction((d) => {
      d.profile = { id: "user_admin", displayName: name, email, role: "admin", workspace: input.business.name.trim(), workspaceId: "ws_main", workspaceStatus: "active", subscription: { months: 3, start, paidUntil: demoEnds(start) }, passwordChangedAt: start };
      d.password = input.account.password;
      d.settings.business = { name: input.business.name.trim(), address: input.business.address.trim(), phone: input.business.phone.trim(), email: cleanEmail(input.business.email), logo: null };
      d.bookings = [];
      d.invoices = [];
      d.packages = [];
      d.crew = [{ id: "crew_admin", name, role: "", isActive: true, userId: "user_admin" }];
      d.counters = { booking: {}, invoice: {} };
    });
    try {
      localStorage.setItem(SESSION, "1");
      localStorage.setItem(LAST_EMAIL, email);
      localStorage.removeItem("cir:welcomed:user_admin"); // the mock reuses the admin id: a new workspace gets its welcome
    } catch {}
    announceAccountChange();
    return { ok: true as const, workspaceName: input.business.name.trim(), demoEnds: demoEnds(start), firstName: firstName(name), signedIn: true };
  });
}

export type AcceptInviteErrors = Partial<{ name: "invalid"; next: "rules"; confirm: "mismatch" }>;
export type AcceptInviteResult = { ok: true; email: string; workspaceName: string } | { ok: false; used: true } | { ok: false; errors: AcceptInviteErrors };

/** /invite "Create password": the one-time link becomes a login; a used or unknown link → { used }. */
export async function acceptInvite(a: { token: string; name: string; next: string; confirm: string }): Promise<AcceptInviteResult> {
  return call("acceptInvite", () => {
    const errors: AcceptInviteErrors = {};
    const n = a.name.trim();
    if (n.length < 2 || n.length > 50) errors.name = "invalid";
    const r = newPasswordRules(a.next);
    if (!r.length || !r.letterAndNumber) errors.next = "rules";
    if (a.next !== a.confirm) errors.confirm = "mismatch";
    if (a.token !== "mock") return { ok: false as const, used: true as const };
    if (Object.keys(errors).length) return { ok: false as const, errors };
    return { ok: true as const, email: "rina@kirana.test", workspaceName: getDb().settings.business.name };
  });
}

/** Ready checklist "Add your bank account": the workspace's default payment instruction (admin). */
export async function saveDefaultPayment(p: PaymentInstruction): Promise<{ ok: true; payment: PaymentInstruction } | { ok: false; errors: ReturnType<typeof validatePayment> }> {
  return call("saveDefaultPayment", () => {
    const errors = validatePayment(p);
    if (Object.keys(errors).length) return { ok: false as const, errors };
    const payment = cleanPayment(p);
    transaction((d) => {
      // Same as update_default_payment (023): into the library, renaming an On one with this bank + number.
      const same = d.paymentInstructions.find((o) => o.isActive && piKey(o) === piKey(payment));
      if (same) savePiTx(d, { ...payment, id: same.id });
      else savePiTx(d, payment);
      d.settings.defaultPayment = payment;
    });
    return { ok: true as const, payment };
  });
}

// ── Payment instructions library (migration 023) ────────────────────────────────────
// Never deleted; Off = not offered for new picks. An edit reaches the bookings that use it, have no invoice and
// aren't canceled. Same rules and error codes as save_payment_instruction / set_payment_instruction_active.
export type PaymentInstructionInput = PaymentInstruction & { id?: string };
export type PaymentInstructionErrors = Partial<Record<keyof PaymentInstruction, "invalid" | "duplicate">>;

const piKey = (p: PaymentInstruction) => `${p.receiptName.trim().toLowerCase()}|${p.accountNumber.trim()}`;
const piSnapshot = (p: PaymentInstruction): PaymentInstruction => ({ receiptName: p.receiptName, accountNumber: p.accountNumber, accountName: p.accountName });
const piRow = (d: Db, p: PaymentInstructionItem): PaymentInstructionRow => {
  const { createdAt: _c, ...rest } = clone(p);
  const mine = d.bookings.filter((b) => b.paymentInstructionId === p.id);
  return { ...rest, bookings: mine.length, pendingBookings: mine.filter((b) => followsLibrary(d, b)).length };
};
/** Still to be invoiced: no invoice that counts, not canceled. */
const followsLibrary = (d: Db, b: Booking) => !b.canceledAt && invoicesOf(d, b.id).length === 0;

export async function listPaymentInstructions(q: { tab?: "active" | "off"; search?: string } = {}): Promise<PaymentInstructionRow[]> {
  return call(null, () => {
    const d = getDb();
    const s = (q.search ?? "").trim().toLowerCase();
    return [...d.paymentInstructions]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .filter((p) => (q.tab === "active" ? p.isActive : q.tab === "off" ? !p.isActive : true))
      .filter((p) => !s || p.receiptName.toLowerCase().includes(s) || p.accountNumber.includes(s) || p.accountName.toLowerCase().includes(s))
      .map((p) => piRow(d, p));
  });
}

function paymentInstructionErrors(d: Db, a: PaymentInstructionInput): PaymentInstructionErrors {
  const e: PaymentInstructionErrors = {};
  for (const k of Object.keys(validatePayment(a)) as (keyof PaymentInstruction)[]) e[k] = "invalid";
  const own = a.id ? d.paymentInstructions.find((p) => p.id === a.id) : undefined;
  if (!Object.keys(e).length && (own?.isActive ?? true) && d.paymentInstructions.some((o) => o.isActive && o.id !== a.id && piKey(o) === piKey(a))) {
    e.accountNumber = "duplicate";
  }
  return e;
}

function savePiTx(d: Db, a: PaymentInstructionInput): { item: PaymentInstructionItem; updatedBookings: number } {
  const clean = cleanPayment(a);
  const stamp = now().toISOString();
  const existing = a.id ? d.paymentInstructions.find((p) => p.id === a.id) : undefined;
  if (!existing) {
    const item: PaymentInstructionItem = { id: `pi_${Date.now().toString(36)}${d.paymentInstructions.length}`, ...clean, isActive: true, createdAt: stamp, updatedAt: today() };
    d.paymentInstructions.push(item);
    return { item, updatedBookings: 0 };
  }
  Object.assign(existing, clean, { updatedAt: today() });
  let updatedBookings = 0;
  for (const b of d.bookings) {
    if (b.paymentInstructionId !== existing.id || !followsLibrary(d, b)) continue;
    if (JSON.stringify(b.paymentInstruction) === JSON.stringify(piSnapshot(existing))) continue;
    b.paymentInstruction = piSnapshot(existing);
    b.updatedAt = stamp;
    updatedBookings++;
  }
  return { item: existing, updatedBookings };
}

export async function savePaymentInstruction(a: PaymentInstructionInput) {
  return call("savePaymentInstruction", () => {
    const d = getDb();
    if (a.id && !d.paymentInstructions.some((p) => p.id === a.id)) throw new Error("not_found");
    const errors = paymentInstructionErrors(d, a);
    if (Object.keys(errors).length) return { ok: false as const, errors };
    const { item, updatedBookings } = transaction((db) => savePiTx(db, a));
    return { ok: true as const, instruction: piRow(getDb(), item), updatedBookings };
  });
}

/** On / Off. Off never touches a booking; On is refused while another On one has this bank + number. */
export async function setPaymentInstructionActive(id: string, active: boolean) {
  return call("savePaymentInstruction", () => {
    const d = getDb();
    const p = d.paymentInstructions.find((x) => x.id === id);
    if (!p) throw new Error("not_found");
    if (active && !p.isActive && d.paymentInstructions.some((o) => o.isActive && o.id !== id && piKey(o) === piKey(p))) return { ok: false as const, error: "duplicate" as const };
    if (p.isActive !== active) transaction((db) => Object.assign(db.paymentInstructions.find((x) => x.id === id)!, { isActive: active, updatedAt: today() }));
    return { ok: true as const, instruction: piRow(getDb(), getDb().paymentInstructions.find((x) => x.id === id)!) };
  });
}

// ── Packages (US-0) ─────────────────────────────────────────────────────────────────
export type PackageRow = Package & { bookings: number };
const withCount = (d: Db, p: Package): PackageRow => ({ ...clone(p), bookings: p.legacyBookings + d.bookings.filter((b) => b.packageId === p.id).length });

export async function listPackages(q: { tab?: "active" | "archived"; search?: string } = {}): Promise<PackageRow[]> {
  return call(null, () => {
    const d = getDb();
    const s = (q.search ?? "").trim().toLowerCase();
    return d.packages
      .filter((p) => (q.tab === "archived" ? !p.isActive : q.tab === "active" ? p.isActive : true))
      .filter((p) => !s || p.name.toLowerCase().includes(s) || p.summary.toLowerCase().includes(s))
      .map((p) => withCount(d, p));
  });
}

export type PackageInput = { id?: string; name: string; price: number | null; summary?: string; description: string };
export type PackageErrors = Partial<Record<"name" | "price" | "description", "required" | "duplicate" | "invalid" | "too_long">>;

function packageErrors(d: Db, a: PackageInput): PackageErrors {
  const e: PackageErrors = {};
  const name = a.name.trim();
  if (!name) e.name = "required";
  else if (d.packages.some((p) => p.isActive && p.id !== a.id && p.name.toLowerCase() === name.toLowerCase())) e.name = "duplicate";
  if (a.price === null || !Number.isSafeInteger(a.price) || a.price < 0) e.price = "invalid";
  if (a.description.length > LIMITS.packageDescriptionMax) e.description = "too_long";
  return e;
}

export async function savePackage(a: PackageInput) {
  return call("savePackage", () => {
    const d = getDb();
    const errors = packageErrors(d, a);
    if (Object.keys(errors).length) return { ok: false as const, errors };
    const p = transaction((db) => {
      const existing = a.id ? db.packages.find((p) => p.id === a.id) : undefined;
      if (existing) {
        // Price changes never touch existing bookings (they keep their snapshot) — PRD US-0.
        Object.assign(existing, { name: a.name.trim(), price: a.price!, summary: a.summary ?? existing.summary, description: a.description, updatedAt: today() });
        return existing;
      }
      const created: Package = { id: `pkg_${Date.now().toString(36)}`, name: a.name.trim(), price: a.price!, summary: a.summary ?? "", description: a.description, isActive: true, archivedAt: null, updatedAt: today(), legacyBookings: 0 };
      db.packages.push(created);
      return created;
    });
    return { ok: true as const, package: withCount(getDb(), p) };
  });
}

export async function archivePackage(id: string) {
  return call("savePackage", () =>
    transaction((d) => {
      const p = d.packages.find((p) => p.id === id);
      if (!p) throw new Error("not_found");
      Object.assign(p, { isActive: false, archivedAt: today(), updatedAt: today() });
      return { ok: true as const };
    }),
  );
}

export async function restorePackage(id: string) {
  return call("savePackage", () => {
    const d = getDb();
    const p = d.packages.find((p) => p.id === id);
    if (!p) throw new Error("not_found");
    if (d.packages.some((o) => o.isActive && o.name.toLowerCase() === p.name.toLowerCase())) return { ok: false as const, error: "duplicate" as const };
    transaction((db) => Object.assign(db.packages.find((x) => x.id === id)!, { isActive: true, archivedAt: null, updatedAt: today() }));
    return { ok: true as const };
  });
}

// ── Crew ────────────────────────────────────────────────────────────────────────────
export async function listCrew(): Promise<Crew[]> {
  return call(null, () => clone(getDb().crew.filter((c) => c.isActive)));
}

/** Crew → Admin & crew: every active person with the number of upcoming bookings (from today, Canceled excluded). */
export async function listPeople(): Promise<Person[]> {
  return call(null, () => {
    const d = getDb();
    const upcoming = filterBookings(d, { view: "calendar", from: today() });
    return d.crew
      .filter((c) => c.isActive)
      .map((c) => {
        const isYou = c.userId === d.profile.id;
        const type = isYou ? d.profile.role : CREW_LOGINS.includes(c.id) ? ("crew" as const) : ("none" as const);
        return { crewId: c.id, name: c.name, jobTitle: c.role, type, isYou, upcomingCount: upcoming.filter((b) => b.crewIds.includes(c.id)).length };
      });
  });
}

// ── Bookings: read ──────────────────────────────────────────────────────────────────
export type BookingRow = Booking & { remaining: number; latestInvoiceType: InvoiceType | null; invoiceTypes: InvoiceType[]; invoiceCount: number };
const toRow = (d: Db, b: Booking): BookingRow => {
  const inv = invoicesOf(d, b.id);
  return { ...clone(b), remaining: b.total - b.totalPaid, latestInvoiceType: inv[0]?.type ?? null, invoiceTypes: [...new Set(inv.map((i) => i.type))], invoiceCount: inv.length };
};

export type BookingQuery = {
  search?: string;
  status?: BookingStatus[];
  crewIds?: string[];
  packageIds?: string[];
  from?: ISODate;
  to?: ISODate;
  /** Calendar & Upcoming rail hide Canceled unless the status filter includes it (US-12). */
  view?: "calendar" | "table";
  sort?: { key: "bookingDate" | "total" | "remaining" | "status"; dir: "asc" | "desc" };
  /** Table default order (no `sort`): upcoming from `today` ascending, then past bookings newest first
   *  (PRD US-7 "booking date asc from today"; Figma 02 opens on 10 Nov). */
  today?: ISODate;
  page?: number;
  pageSize?: 10 | 20 | 25 | 50;
};

const STATUS_ORDER: Record<BookingStatus, number> = { draft: 0, partially_paid: 1, paid: 2, canceled: 3 };

export function matchesSearch(b: Booking, raw: string): boolean {
  const s = raw.trim().toLowerCase();
  if (!s) return true;
  if (b.bookingName.toLowerCase().includes(s) || b.clientName.toLowerCase().includes(s) || b.ref.toLowerCase().includes(s)) return true;
  const digits = s.replace(/\D/g, "");
  if (digits.length >= 3) {
    const phone = b.clientPhone.replace(/\D/g, ""); // 6281234567890
    const local = `0${phone.slice(2)}`; // 081234567890
    return phone.includes(digits) || local.includes(digits);
  }
  return false;
}

export function filterBookings(d: Db, q: BookingQuery): BookingRow[] {
  let rows = d.bookings.map((b) => toRow(d, b));
  if (q.view === "calendar" && !q.status?.includes("canceled")) rows = rows.filter((r) => r.status !== "canceled");
  if (q.search) rows = rows.filter((r) => matchesSearch(r, q.search!));
  if (q.status?.length) rows = rows.filter((r) => q.status!.includes(r.status));
  if (q.crewIds?.length) rows = rows.filter((r) => r.crewIds.some((c) => q.crewIds!.includes(c))); // OR within crew
  if (q.packageIds?.length) rows = rows.filter((r) => q.packageIds!.includes(r.packageId));
  // Invoice type: bookings that HAVE an invoice of a selected type (Figma 02 lists Sari & Dimas under "DP"
  // although its latest invoice is a Partial) — PRD US-8 updated to match.
  if (q.from) rows = rows.filter((r) => r.bookingDate >= q.from!);
  if (q.to) rows = rows.filter((r) => r.bookingDate <= q.to!);
  if (!q.sort && q.today) {
    const t = q.today;
    rows.sort((a, b) => {
      const ua = a.bookingDate >= t, ub = b.bookingDate >= t;
      if (ua !== ub) return ua ? -1 : 1;
      const v = a.bookingDate.localeCompare(b.bookingDate) * (ua ? 1 : -1);
      return v || a.createdAt.localeCompare(b.createdAt);
    });
    return rows;
  }
  const { key, dir } = q.sort ?? { key: "bookingDate", dir: "asc" };
  const sign = dir === "asc" ? 1 : -1;
  rows.sort((a, b) => {
    const v = key === "bookingDate" ? a.bookingDate.localeCompare(b.bookingDate) : key === "status" ? STATUS_ORDER[a.status] - STATUS_ORDER[b.status] : a[key] - b[key];
    return v * sign || a.createdAt.localeCompare(b.createdAt); // stable: creation time
  });
  return rows;
}

export async function listBookings(q: BookingQuery = {}) {
  return call(null, () => {
    const all = filterBookings(getDb(), q);
    // Same rule as the SQL list_bookings: junk / NaN → default; otherwise floor, then clamp (size 1–100).
    // "" / NaN / junk → default; ±Infinity (incl. overflow like 1e400) → clamped like any huge number (as SQL does).
    const num = (v: unknown, d: number) => {
      if (v === undefined || v === null || v === "") return d;
      const n = Number(v);
      if (Number.isNaN(n)) return d;
      return Number.isFinite(n) ? Math.floor(n) : n > 0 ? Number.MAX_SAFE_INTEGER : -Number.MAX_SAFE_INTEGER;
    };
    const size = Math.max(1, Math.min(100, num(q.pageSize, 10))) as 10 | 20 | 25 | 50;
    const pages = Math.max(1, Math.ceil(all.length / size));
    const page = Math.min(Math.max(1, num(q.page, 1)), pages);
    return { rows: all.slice((page - 1) * size, page * size), total: all.length, page, pages, pageSize: size };
  });
}

/** Every matching row, no paging (calendar, insights). Query-shaped replacement for filterBookings(getDb(), q). */
export async function listAllBookings(q: BookingQuery = {}): Promise<BookingRow[]> {
  return call(null, () => filterBookings(getDb(), q));
}

/** How many bookings exist at all (first-use state, "Showing x of y"). */
export async function countBookings(): Promise<number> {
  return call(null, () => getDb().bookings.length);
}

export type BookingDetail = BookingRow & { invoices: Invoice[]; crew: Crew[]; package: Package | null };
export async function getBooking(id: string): Promise<BookingDetail | null> {
  return call(null, () => {
    const d = getDb();
    const b = d.bookings.find((x) => x.id === id || x.ref === id);
    if (!b) return null;
    return { ...toRow(d, b), invoices: clone(invoicesOf(d, b.id)), crew: clone(d.crew.filter((c) => b.crewIds.includes(c.id))), package: clone(d.packages.find((p) => p.id === b.packageId) ?? null) };
  });
}

// ── Bookings: write (save_booking) ──────────────────────────────────────────────────
export type BookingInput = {
  id?: string;
  bookingName?: string;
  clientName: string;
  clientPhone: string;
  packageId: string | null;
  bookingDate: ISODate | null;
  /** "HH:MM" or null. Left out → null (2026-11-21 fields are optional for older callers). */
  eventStart?: string | null;
  location?: string;
  notes?: string;
  items: { name: string; price: number | null; qty: number | null }[];
  crewIds: string[];
  terms: string;
  /** The library entry picked (023): required on a new booking. Left out on an edit → the booking keeps its own. */
  paymentInstructionId?: string | null;
  /** "Use latest": copy the current library details of the same entry again. */
  refreshPayment?: boolean;
  /** P7 optimistic concurrency: the `updatedAt` the form loaded. Someone else saved since → errors.booking = "conflict". */
  expectedUpdatedAt?: string;
};
export type BookingErrorCode = "required" | "length" | "invalid" | "archived" | "inactive" | "too_long" | "below_paid" | "canceled" | "conflict";
export type BookingErrors = Partial<Record<"clientName" | "clientPhone" | "packageId" | "bookingDate" | "eventStart" | "location" | "notes" | "terms" | "paymentInstructionId" | "total" | "booking", BookingErrorCode>> & {
  items?: Record<number, Partial<Record<"name" | "price" | "qty", "required" | "invalid">>>;
  minimumTotal?: number;
};

export function validateBookingInput(d: Db, a: BookingInput): BookingErrors {
  const e: BookingErrors = {};
  const existing = a.id ? d.bookings.find((b) => b.id === a.id) : undefined;
  if (existing?.canceledAt) e.booking = "canceled";
  else if (existing && a.expectedUpdatedAt && existing.updatedAt !== a.expectedUpdatedAt) e.booking = "conflict"; // P7
  const name = a.clientName.trim();
  if (!name) e.clientName = "required";
  else if (name.length < LIMITS.clientNameMin || name.length > LIMITS.clientNameMax) e.clientName = "length";
  if (!a.clientPhone.trim()) e.clientPhone = "required";
  else if (!normalizePhone(a.clientPhone)) e.clientPhone = "invalid";
  const pkg = a.packageId ? d.packages.find((p) => p.id === a.packageId) : undefined;
  if (!pkg) e.packageId = "required";
  else if (!pkg.isActive && existing?.packageId !== pkg.id) e.packageId = "archived"; // §2.4 rule 13
  if (!a.bookingDate) e.bookingDate = "required";
  else if (Number.isNaN(Date.UTC(parseISODate(a.bookingDate).y, 0, 1))) e.bookingDate = "invalid";
  if (a.eventStart && !EVENT_START_RE.test(a.eventStart)) e.eventStart = "invalid";
  if ((a.location ?? "").length > LIMITS.locationMax) e.location = "too_long";
  if ((a.notes ?? "").length > LIMITS.notesMax) e.notes = "too_long";
  if (a.terms.length > LIMITS.termsMax) e.terms = "too_long";
  // 023: picked by id. A new booking needs one; an Off one is only kept by the booking that already has it.
  const pi = a.paymentInstructionId ? d.paymentInstructions.find((p) => p.id === a.paymentInstructionId) : undefined;
  if (!pi) {
    if (!existing || a.paymentInstructionId) e.paymentInstructionId = "required";
  } else if (!pi.isActive && existing?.paymentInstructionId !== pi.id) e.paymentInstructionId = "inactive";
  a.items.forEach((it, i) => {
    const ie: Partial<Record<"name" | "price" | "qty", "required" | "invalid">> = {};
    if (!it.name.trim()) ie.name = "required";
    if (it.price === null) ie.price = "required";
    else if (!Number.isSafeInteger(it.price) || it.price < 0) ie.price = "invalid";
    if (it.qty === null) ie.qty = "required";
    else if (!Number.isInteger(it.qty) || it.qty < LIMITS.qtyMin || it.qty > LIMITS.qtyMax) ie.qty = "invalid";
    if (Object.keys(ie).length) (e.items ??= {})[i] = ie;
  });
  if (existing && pkg && !e.items) {
    const price = existing.packageId === pkg.id ? existing.packagePriceSnapshot : pkg.price;
    const total = bookingTotal(price, a.items.map((i) => ({ name: i.name, price: i.price!, qty: i.qty! })));
    const r = validateTotalAgainstPaid(total, existing.totalPaid); // §2.4 rule 10
    if (!r.ok) {
      e.total = "below_paid";
      e.minimumTotal = r.minimum;
    }
  }
  return e;
}

export async function saveBooking(a: BookingInput) {
  return call("saveBooking", () => {
    const errors = validateBookingInput(getDb(), a);
    if (Object.keys(errors).length) return { ok: false as const, errors };
    const b = transaction((d) => saveBookingTx(d, a));
    return { ok: true as const, booking: toRow(getDb(), b) };
  });
}

function saveBookingTx(d: Db, a: BookingInput): Booking {
  const pkg = d.packages.find((p) => p.id === a.packageId)!;
  const stamp = now().toISOString();
  const existing = a.id ? d.bookings.find((b) => b.id === a.id) : undefined;
  const repick = !existing || existing.packageId !== pkg.id; // snapshot only on (re)pick — US-0
  // Payment details are copied from the library, never from the form: on a new pick or "Use latest" only (023).
  const pi = d.paymentInstructions.find((p) => p.id === a.paymentInstructionId);
  const repickPayment = !!pi && (!existing || existing.paymentInstructionId !== pi.id || !!a.refreshPayment);
  const b: Booking = existing ?? {
    id: `bk_${Date.now().toString(36)}`,
    ref: nextNumber(d, "booking", year()),
    bookingName: "",
    clientName: "",
    clientPhone: "",
    packageId: pkg.id,
    packageNameSnapshot: pkg.name,
    packagePriceSnapshot: pkg.price,
    bookingDate: a.bookingDate!,
    eventStart: null,
    location: "",
    notes: "",
    terms: "",
    paymentInstruction: piSnapshot(pi!),
    paymentInstructionId: pi!.id,
    items: [],
    crewIds: [],
    total: 0,
    totalPaid: 0,
    status: "draft",
    canceledAt: null,
    canceledBy: null,
    cancelReason: null,
    createdBy: ACTOR(),
    createdAt: stamp,
    updatedAt: stamp,
  };
  Object.assign(b, {
    clientName: a.clientName.trim(),
    clientPhone: normalizePhone(a.clientPhone)!,
    bookingName: a.bookingName?.trim() || `${a.clientName.trim()} · ${pkg.name}`,
    packageId: pkg.id,
    ...(repick ? { packageNameSnapshot: pkg.name, packagePriceSnapshot: pkg.price } : {}),
    bookingDate: a.bookingDate!,
    eventStart: a.eventStart || null,
    location: (a.location ?? "").trim(),
    notes: (a.notes ?? "").trim(),
    terms: a.terms,
    ...(repickPayment ? { paymentInstruction: piSnapshot(pi), paymentInstructionId: pi.id } : {}),
    items: a.items.map((it, i) => ({ id: `${b.id}_i${i + 1}`, name: it.name.trim(), price: it.price!, qty: it.qty! })),
    crewIds: [...new Set(a.crewIds)].filter((c) => d.crew.some((x) => x.id === c)),
    updatedAt: stamp,
  });
  if (!existing) d.bookings.push(b);
  recompute(d, b);
  if (b.total < b.totalPaid) throw new Error("below_paid"); // defence in depth (rule 10)
  return b;
}

// ── Invoices (create_invoice) ───────────────────────────────────────────────────────
export type InvoiceInput = {
  bookingId: string;
  type: InvoiceType;
  dp?: { method: DpMethod; value: number };
  amount?: number;
  /** P7: with no unsaved edits, the version the screen showed — a newer save elsewhere → conflict. */
  expectedUpdatedAt?: string;
};

/** One transaction: lock booking (single-threaded here), re-validate against the server total, number, snapshot, recompute. */
export async function createInvoice(a: InvoiceInput) {
  return saveBookingAndCreateInvoice(null, a);
}

class InvoiceRejected extends Error {
  constructor(readonly code: InvoiceError) {
    super(code);
  }
}

/**
 * Confirm in the invoice modal (PRD US-2, PLAN §5): save the booking if it's new or has unsaved edits, then create
 * the invoice — one transaction, so a failure leaves nothing behind (Bookings 23: "Nothing was saved").
 * `booking` null → the booking is already saved and unchanged; `a.bookingId` names it.
 */
export async function saveBookingAndCreateInvoice(booking: BookingInput | null, a: Omit<InvoiceInput, "bookingId"> & { bookingId?: string }) {
  return call("createInvoice", () => {
    if (booking) {
      const errors = validateBookingInput(getDb(), booking);
      if (Object.keys(errors).length) return { ok: false as const, error: "booking_invalid" as const, errors };
    } else {
      const bk = getDb().bookings.find((x) => x.id === a.bookingId);
      if (!bk) return { ok: false as const, error: "not_found" as const };
      if (a.expectedUpdatedAt && bk.updatedAt !== a.expectedUpdatedAt) return { ok: false as const, error: "booking_invalid" as const, errors: { booking: "conflict" } as BookingErrors };
    }
    try {
      const { bk, inv } = transaction((db) => {
        const bk = booking ? saveBookingTx(db, booking) : db.bookings.find((x) => x.id === a.bookingId)!;
        const count = invoicesOf(db, bk.id).length;
        const v = validateInvoice({ total: bk.total, totalPaid: bk.totalPaid, invoiceCount: count, canceled: !!bk.canceledAt }, { type: a.type, dp: a.dp, amount: a.amount });
        if (!v.ok) throw new InvoiceRejected(v.error); // rolls the booking save back too
        const number = nextNumber(db, "invoice", year());
        const inv = buildInvoice(db, bk, {
          id: `inv_${number.slice(-4)}_${Date.now().toString(36)}`,
          number,
          type: a.type,
          amount: v.amount,
          issuedAt: now().toISOString(),
          dpMethod: a.type === "dp" ? a.dp!.method : null,
          dpPercentage: a.type === "dp" && a.dp!.method === "percentage" ? a.dp!.value : null,
          createdBy: ACTOR(),
        }, { freezeLogo: true });
        db.invoices.push(inv);
        recompute(db, bk);
        return { bk, inv };
      });
      const d = getDb();
      return { ok: true as const, invoice: clone(inv), booking: toRow(d, d.bookings.find((x) => x.id === bk.id)!), invoices: clone(invoicesOf(d, bk.id)) };
    } catch (e) {
      if (e instanceof InvoiceRejected) return { ok: false as const, error: e.code };
      throw e;
    }
  });
}


// ── Cancel (cancel_booking, US-12) ──────────────────────────────────────────────────
export async function cancelBooking(id: string, reason: string) {
  return call("cancelBooking", () => {
    const d = getDb();
    const b = d.bookings.find((x) => x.id === id);
    if (!b) return { ok: false as const, error: "not_found" as const };
    if (b.status !== "draft" && b.status !== "partially_paid") return { ok: false as const, error: "not_allowed" as const }; // rule 12
    if (reason.length > LIMITS.cancelReasonMax) return { ok: false as const, error: "reason_too_long" as const };
    transaction((db) => {
      const bk = db.bookings.find((x) => x.id === id)!;
      Object.assign(bk, { canceledAt: now().toISOString(), canceledBy: ACTOR(), cancelReason: reason.trim() || null, updatedAt: now().toISOString() });
      recompute(db, bk);
    });
    return { ok: true as const, booking: toRow(getDb(), getDb().bookings.find((x) => x.id === id)!) };
  });
}

// ── Dashboard (KPIs, Upcoming, crew schedule) ───────────────────────────────────────
const monthOf = (iso: string) => iso.slice(0, 7);
const prevMonth = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

/** KPI row for one month (the month open in the calendar; Figma 01; PRD US-12 excludes Canceled from bookings +
 *  outstanding, keeps their invoices in collected). Outstanding: the remaining on Partially paid bookings dated in `ym`. */
export function computeKpis(d: Db, ym = monthOf(today())) {
  const live = d.bookings.filter((b) => !b.canceledAt);
  const count = (m: string) => live.filter((b) => monthOf(b.bookingDate) === m).length;
  const partial = live.filter((b) => b.status === "partially_paid" && monthOf(b.bookingDate) === ym);
  const collected = (m: string) => d.invoices.filter((i) => !i.voidedAt && monthOf(isoToLocalDate(i.issuedAt)) === m).reduce((s, i) => s + i.amount, 0);
  return {
    bookingsThisMonth: count(ym),
    bookingsPrevMonth: count(prevMonth(ym)),
    outstanding: partial.reduce((s, b) => s + (b.total - b.totalPaid), 0),
    outstandingCount: partial.length,
    collectedThisMonth: collected(ym),
    collectedPrevMonth: collected(prevMonth(ym)),
  };
}
export async function getKpis(ym?: string) {
  return call(null, () => computeKpis(getDb(), ym));
}

/** Upcoming rail: next 7 days from today (inclusive), Canceled hidden, sorted by date then creation. */
export async function getUpcoming(days = 7) {
  return call(null, () => filterBookings(getDb(), { view: "calendar", from: today(), to: addDays(today(), days - 1) }));
}

/** Crew schedule popover (US-9): bookings this month + upcoming from today. */
export async function getCrewSchedule(crewId: string) {
  return call(null, () => {
    const d = getDb();
    const crew = d.crew.find((c) => c.id === crewId);
    if (!crew) return null;
    const mine = filterBookings(d, { view: "calendar", crewIds: [crewId] });
    return { crew: clone(crew), monthCount: mine.filter((b) => monthOf(b.bookingDate) === monthOf(today())).length, upcoming: mine.filter((b) => b.bookingDate >= today()) };
  });
}

/** The PDF's only data source (US-10): the invoice snapshot as issued, ready to print. Op "generatePdf" so
 *  ?fail=generatePdf drives Bookings 37. The invoice itself is never touched by a PDF failure.
 *  Business block (decided 2026-12-07): the snapshot's own, so a later business change never alters an issued invoice.
 *  A snapshot without a `logo` key was issued before the business was frozen (migration 022) → today's business. */
export async function getInvoiceSnapshot(invoiceId: string) {
  return call("generatePdf", () => {
    const db = getDb();
    const inv = db.invoices.find((i) => i.id === invoiceId || i.number === invoiceId);
    if (!inv) throw new Error(`invoice ${invoiceId} not found`);
    const s = clone(inv.snapshot);
    return "logo" in s.business ? s : { ...s, business: clone(db.settings.business) };
  });
}

/** Business profile + bank details for the PDF (PRD §4.3 Settings). */
export async function getSettings() {
  return call(null, () => clone(getDb().settings));
}

/** Business information shown in Workspace settings and printed in the invoice PDF's Brand row (PRD US-14). */
export async function getBusiness(): Promise<Business> {
  return call(null, () => clone(getDb().settings.business));
}
/** Save the business information. Validated here like the form (name, address, email, phone, logo). The PDF reads the
 *  current value at download, so the next PDF shows it; invoice figures stay the snapshot's. */
export async function updateBusiness(input: Business) {
  return call("updateBusiness", () => {
    const errors: BusinessErrors = validateBusiness(input);
    if (Object.keys(errors).length) return { ok: false as const, errors };
    transaction((d) => {
      d.settings.business = cleanBusiness(input);
    });
    return { ok: true as const, business: clone(getDb().settings.business) };
  });
}
