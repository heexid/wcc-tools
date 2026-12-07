// Organization Setup (context/ORGANIZATION-SETUP-PLAN.md): the wizard's field rules, shared by the form (checked on
// blur and on Continue) and the server action (checked again before provision_workspace, which checks a third time).
import { validateBusiness, type BusinessErrors } from "@/lib/booking/business";
import { newPasswordRules } from "@/lib/data/shared";
import { addDays, type ISODate } from "@/lib/format";
import type { Business } from "@/lib/data/types";

export type Role = "admin" | "crew";
export type Account = { name: string; email: string; password: string };
export type Invite = { email: string; role: Role };
export type SetupInput = { account: Account; business: Business; invites: Invite[] };
export type AccountErrors = Partial<Record<keyof Account, string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MAX_INVITES = 50;
/** sessionStorage key of the wizard's draft (never the password). Cleared when Ready's "Open CIR" is pressed. */
export const SETUP_DRAFT = "cir:setup";

export const SETUP_MSG = {
  name: "Enter your full name, 2–50 characters",
  email: "Enter a valid email address",
  emailTaken: "This email already has a CIR account",
  password: "Use a password that meets both rules",
  inviteEmail: "Enter a valid email address",
  inviteYou: "That’s your email. You’re already the admin",
  inviteTwice: "This person is already in the list",
  inviteTaken: "This email already has a CIR account",
  inviteMax: `You can invite up to ${MAX_INVITES} people now. Add more later from Crew`,
};

export const cleanEmail = (v: string) => v.trim().toLowerCase();
export const isEmail = (v: string) => EMAIL.test(v.trim()) && v.trim().length <= 254;

export function validateAccount(a: Account): AccountErrors {
  const e: AccountErrors = {};
  const name = a.name.trim();
  if (name.length < 2 || name.length > 50) e.name = SETUP_MSG.name;
  if (!isEmail(a.email)) e.email = SETUP_MSG.email;
  const r = newPasswordRules(a.password);
  if (!r.length || !r.letterAndNumber || new TextEncoder().encode(a.password).length > 72) e.password = SETUP_MSG.password;
  return e;
}

/** Business step: the Business information rules (US-14), without the logo. */
export const validateBusinessStep = (b: Business): BusinessErrors => {
  const { logo: _logo, ...e } = validateBusiness({ ...b, logo: null });
  return e;
};

/** An email typed into the Team step's invite row. null = it can be added. */
export function inviteError(email: string, adminEmail: string, list: Invite[]): string | null {
  const v = cleanEmail(email);
  if (!isEmail(v)) return SETUP_MSG.inviteEmail;
  if (v === cleanEmail(adminEmail)) return SETUP_MSG.inviteYou;
  if (list.some((i) => cleanEmail(i.email) === v)) return SETUP_MSG.inviteTwice;
  if (list.length >= MAX_INVITES) return SETUP_MSG.inviteMax;
  return null;
}

/** Every rule at once (the server's check). Empty = valid. */
export function validateSetup(s: SetupInput): string[] {
  const out = [...Object.keys(validateAccount(s.account)).map((k) => `account.${k}`), ...Object.keys(validateBusinessStep(s.business)).map((k) => `business.${k}`)];
  const seen: Invite[] = [];
  for (const i of s.invites ?? []) {
    if ((i.role !== "admin" && i.role !== "crew") || inviteError(i.email, s.account.email, seen)) out.push("invites");
    seen.push(i);
  }
  return out;
}

/** The 3-month demo (decision D1): the last day with full access is start + 3 months − 1 day. */
export function demoEnds(start: ISODate): ISODate {
  const [y, m, d] = start.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + 3, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last)); // 30 Nov + 3 months → 28 Feb, as Postgres' interval arithmetic does
  return addDays(target.toISOString().slice(0, 10) as ISODate, -1);
}

/** "2 Mar 2027" (the Ready screen and the emails). */
export function formatDemoDate(iso: ISODate): string {
  const [y, m, d] = iso.split("-").map(Number);
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "Ayu Lestari" → "AL"; one word → its first two letters. */
export function initials(nameOrEmail: string): string {
  const base = nameOrEmail.includes("@") ? nameOrEmail.split("@")[0].replace(/[._-]+/g, " ") : nameOrEmail;
  const words = base.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";
