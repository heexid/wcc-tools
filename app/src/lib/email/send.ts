// App-sent email (ORGANIZATION-SETUP-PLAN D10): the "workspace ready" email to a new admin and the one-time invite.
// Password reset stays with Supabase Auth (supabase/email/reset-password.html); these two are the app's own, because an
// invite link must never expire (D7) and Auth's links always do.
// Templates live in app/emails/*.html (traced into the server bundle, next.config.ts). Their placeholders keep the
// Go-template look of the Supabase templates; render() supports exactly what they use: {{ .Email }}, {{ .SiteURL }},
// {{ .Data.key }}, and {{ if eq .Data.key "value" }}…{{ else }}…{{ end }}. Every value is HTML-escaped.
// Transport: SMTP from the env (SMTP_HOST / PORT / USER / PASS / FROM, today the same Gmail account Auth uses). Without
// SMTP_HOST (local dev, tests) the email is written to the server log instead, with its link, so the flow can be followed.
import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import nodemailer, { type Transporter } from "nodemailer";

export type Template = "workspace-created-admin" | "invite-crew";
export type Mail = { template: Template; to: string; subject: string; siteUrl: string; data: Record<string, string> };

const DIR = join(process.cwd(), "emails");
const cache = new Map<Template, string>();
const load = (t: Template) => {
  let html = cache.get(t);
  if (!html) cache.set(t, (html = readFileSync(join(DIR, `${t}.html`), "utf8")));
  return html;
};

const escape = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Fills a template. Unknown placeholders throw, so a typo never ships as "{{ .Data.x }}" in someone's inbox. */
export function render(html: string, v: { email: string; siteUrl: string; data: Record<string, string> }): string {
  const value = (path: string) => {
    if (path === "Email") return v.email;
    if (path === "SiteURL") return v.siteUrl;
    const m = /^Data\.(\w+)$/.exec(path);
    if (m && m[1] in v.data) return v.data[m[1]];
    throw new Error(`email template: unknown placeholder .${path}`);
  };
  const withIfs = html.replace(/\{\{\s*if eq \.(\S+) "([^"]*)"\s*\}\}([\s\S]*?)\{\{\s*else\s*\}\}([\s\S]*?)\{\{\s*end\s*\}\}/g, (_, path, want, yes, no) =>
    value(path) === want ? yes : no,
  );
  const out = withIfs.replace(/\{\{\s*\.(\S+)\s*\}\}/g, (_, path) => escape(value(path)));
  // The leading comment is documentation for this repo, not for the reader's mail client.
  return out.replace(/<!--[\s\S]*?-->\s*/, "");
}

/** Plain-text part: the visible text, links kept (spam filters and text-only clients). */
export function toText(html: string): string {
  return html
    .replace(/<head[\s\S]*?<\/head>/i, "")
    .replace(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a\s*>/gi, (_, href, label) => `${label.replace(/<[^>]+>/g, "").trim()}: ${href}`)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(tr|p|div|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

let transport: Transporter | null = null;
function smtp(): Transporter | null {
  if (!process.env.SMTP_HOST) return null;
  transport ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  return transport;
}

/** Sends one email. Resolves false (and logs) on failure: callers treat email as best effort after the data is saved. */
export async function sendMail(m: Mail): Promise<boolean> {
  try {
    const html = render(load(m.template), { email: m.to, siteUrl: m.siteUrl, data: m.data });
    const t = smtp();
    if (!t) {
      // Hosted without SMTP: say so loudly, never print the link (an invite link is a credential).
      const hosted = process.env.NEXT_PUBLIC_APP_ENV === "staging" || process.env.NEXT_PUBLIC_APP_ENV === "production";
      if (hosted) {
        console.error(`[email:${m.template}] SMTP_HOST is not set: not sent (subject "${m.subject}")`);
        return false;
      }
      const link = /href="([^"]+)"/.exec(html.slice(html.indexOf("<body")))?.[1] ?? "";
      console.info(`[email:${m.template}] (no SMTP_HOST, not sent) to=${m.to} subject="${m.subject}" link=${link}`);
      return true;
    }
    await t.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to: m.to, subject: m.subject, html, text: toText(html) });
    return true;
  } catch (e) {
    console.error(`[email:${m.template}] couldn't send:`, (e as Error).message);
    return false;
  }
}
