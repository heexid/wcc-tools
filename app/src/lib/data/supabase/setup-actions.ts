"use server";
// Organization Setup (context/ORGANIZATION-SETUP-PLAN.md §4.1) for the Supabase data source.
//   createWorkspaceAction — the wizard's "Create workspace": rules again, provision_workspace (one transaction, service
//                           role), sign the new admin in on this device, then the emails (after the response).
//   checkEmailAction      — Account step "Continue": is the email free? Rate-limited (it says whether an account exists).
//   acceptInviteAction    — /invite "Create password": the one-time link → a login in the inviting workspace.
//   saveDefaultPaymentAction — Ready checklist "Add your bank account", with the admin's own session.
// provision_workspace / accept_invite / invite_preview run only with the service-role key, which never leaves the server.
import { createHash, randomBytes } from "node:crypto";
import { after } from "next/server";
import { headers } from "next/headers";
import { cleanPayment, validatePayment, type PaymentErrors } from "@/lib/booking/payment";
import { newPasswordRules } from "@/lib/data/shared";
import { sendMail } from "@/lib/email/send";
import { take } from "@/lib/rate-limit";
import { cleanEmail, demoEnds, firstName, formatDemoDate, isEmail, validateSetup, type SetupInput } from "@/lib/setup/rules";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import type { ISODate } from "@/lib/format";
import type { PaymentInstruction } from "@/lib/data/types";

type Net = { ok: false; network: true };
const NET: Net = { ok: false, network: true };
const HOUR = 60 * 60 * 1000;

async function client() {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "local";
  // Links in the emails point back to the site the person signed up on (Next has already checked the action's Origin).
  const origin = process.env.SITE_URL || h.get("origin") || `https://${h.get("host")}`;
  return { ip, origin: origin.replace(/\/$/, "") };
}

const token = () => randomBytes(32).toString("base64url");
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

export type CreateWorkspaceResult =
  | { ok: true; data: { workspaceName: string; demoEnds: ISODate; firstName: string; signedIn: boolean } }
  | { ok: false; code: "email_taken" | "invite_taken" | "invalid" | "rate_limited" }
  | Net;

export async function createWorkspaceAction(input: SetupInput & { website?: string }): Promise<CreateWorkspaceResult> {
  try {
    const { ip, origin } = await client();
    if (input.website) return { ok: false, code: "invalid" }; // the honeypot field people never see
    if (!take(`setup:${ip}`, 5, HOUR)) return { ok: false, code: "rate_limited" };
    if (validateSetup(input).length) return { ok: false, code: "invalid" };

    const adminEmail = cleanEmail(input.account.email);
    const invites = input.invites.map((i) => ({ email: cleanEmail(i.email), role: i.role, token: token() }));
    const admin = supabaseAdmin();
    const { data, error } = await admin.rpc("provision_workspace" as never, {
      p: {
        admin: { name: input.account.name.trim(), email: adminEmail, password: input.account.password },
        business: { name: input.business.name.trim(), phone: input.business.phone.trim(), address: input.business.address.trim(), email: cleanEmail(input.business.email) },
        invites: invites.map((i) => ({ email: i.email, role: i.role, tokenHash: sha256(i.token) })),
      },
    } as never);
    if (error) {
      if (error.message === "email_taken") {
        const free = await admin.rpc("email_available" as never, { p_email: adminEmail } as never);
        return { ok: false, code: free.data === true ? "invite_taken" : "email_taken" };
      }
      if (error.code === "P0001" || error.code === "23514") return { ok: false, code: "invalid" };
      console.error("provision_workspace:", error.code, error.message);
      return NET;
    }
    const made = data as { paidUntil: ISODate };
    const workspaceName = input.business.name.trim();
    const name = input.account.name.trim();

    // Signed in on this device, so "Open CIR" goes straight in. A failure here isn't a failed setup: Login works.
    const sb = await supabaseServer();
    const signIn = await sb.auth.signInWithPassword({ email: adminEmail, password: input.account.password });

    // Emails after the response (best effort: the workspace exists either way; a failure is logged).
    after(async () => {
      const ends = formatDemoDate(made.paidUntil);
      await sendMail({
        template: "workspace-created-admin",
        to: adminEmail,
        subject: `${workspaceName} is ready on CIR`,
        siteUrl: origin,
        data: { display_name: name, workspace_name: workspaceName, demo_ends: ends },
      });
      for (const i of invites)
        await sendMail({
          template: "invite-crew",
          to: i.email,
          subject: `You’re invited to ${workspaceName} on CIR`,
          siteUrl: origin,
          data: { workspace_name: workspaceName, invited_by: name, role: i.role, invite_url: `${origin}/invite?token=${i.token}` },
        });
    });

    return { ok: true, data: { workspaceName, demoEnds: made.paidUntil ?? demoEnds(new Date().toISOString().slice(0, 10) as ISODate), firstName: firstName(name), signedIn: !signIn.error } };
  } catch (e) {
    console.error("createWorkspaceAction:", (e as Error).message);
    return NET;
  }
}

export async function checkEmailAction(email: string): Promise<{ ok: true; data: { available: boolean } } | { ok: false; code: "rate_limited" } | Net> {
  try {
    const { ip } = await client();
    if (!take(`email:${ip}`, 20, 10 * 60 * 1000)) return { ok: false, code: "rate_limited" };
    if (!isEmail(email)) return { ok: true, data: { available: true } }; // the form shows the format error itself
    const { data, error } = await supabaseAdmin().rpc("email_available" as never, { p_email: cleanEmail(email) } as never);
    if (error) return NET;
    return { ok: true, data: { available: data === true } };
  } catch {
    return NET;
  }
}

export type AcceptInviteErrors = Partial<{ name: "invalid"; next: "rules"; confirm: "mismatch" }>;
export type AcceptInviteResult =
  | { ok: true; data: { email: string; workspaceName: string } }
  | { ok: false; used: true }
  | { ok: false; errors: AcceptInviteErrors }
  | { ok: false; code: "rate_limited" | "email_taken" }
  | Net;

export async function acceptInviteAction(a: { token: string; name: string; next: string; confirm: string }): Promise<AcceptInviteResult> {
  try {
    const { ip } = await client();
    if (!take(`invite:${ip}`, 30, HOUR)) return { ok: false, code: "rate_limited" };
    const errors: AcceptInviteErrors = {};
    const name = a.name.trim();
    if (name.length < 2 || name.length > 50) errors.name = "invalid";
    const r = newPasswordRules(a.next);
    if (!r.length || !r.letterAndNumber) errors.next = "rules";
    if (a.next !== a.confirm) errors.confirm = "mismatch";
    if (Object.keys(errors).length) return { ok: false, errors };

    const { data, error } = await supabaseAdmin().rpc("accept_invite" as never, { p_token: a.token, p_name: name, p_password: a.next } as never);
    if (error) {
      if (error.message === "invite_used") return { ok: false, used: true };
      if (error.message === "invalid:name") return { ok: false, errors: { name: "invalid" } };
      if (error.message === "invalid:password") return { ok: false, errors: { next: "rules" } };
      if (error.message === "email_taken") return { ok: false, code: "email_taken" };
      console.error("accept_invite:", error.code, error.message);
      return NET;
    }
    const d = data as { email: string; workspaceName: string };
    return { ok: true, data: { email: d.email, workspaceName: d.workspaceName } };
  } catch {
    return NET;
  }
}

export async function saveDefaultPaymentAction(p: PaymentInstruction): Promise<{ ok: true; data: PaymentInstruction } | { ok: false; errors: PaymentErrors } | { ok: false; code: "forbidden" } | Net> {
  const errors = validatePayment(p);
  if (Object.keys(errors).length) return { ok: false, errors };
  try {
    const sb = await supabaseServer();
    const { data, error } = await sb.rpc("update_default_payment" as never, { p: cleanPayment(p) } as never);
    if (error) return error.code === "P0001" || error.code === "42501" ? { ok: false, code: "forbidden" } : NET;
    return { ok: true, data: data as PaymentInstruction };
  } catch {
    return NET;
  }
}
