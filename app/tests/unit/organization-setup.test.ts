// Organization Setup (ORGANIZATION-SETUP-PLAN OS3): wizard rules, the demo end date, email templates, the rate limit.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { render, toText } from "@/lib/email/send";
import { resetRateLimits, take } from "@/lib/rate-limit";
import { demoEnds, formatDemoDate, initials, inviteError, validateAccount, validateBusinessStep, validateSetup, SETUP_MSG } from "@/lib/setup/rules";

const account = { name: "Ayu Lestari", email: "ayu@kirana.test", password: "secret123" };
const business = { name: "Kirana Wedding", phone: "+62 21-555-0100", address: "Jl. Kemang Raya No. 12", email: "ayu@kirana.test" };

describe("account rules", () => {
  it("accepts a complete account", () => expect(validateAccount(account)).toEqual({}));
  it("names: 2–50 characters", () => {
    expect(validateAccount({ ...account, name: " A " }).name).toBe(SETUP_MSG.name);
    expect(validateAccount({ ...account, name: "x".repeat(51) }).name).toBe(SETUP_MSG.name);
  });
  it("emails need a domain", () => expect(validateAccount({ ...account, email: "ayu@kirana" }).email).toBe(SETUP_MSG.email));
  it("passwords: 8+, a letter and a number, ≤ 72 bytes (bcrypt)", () => {
    expect(validateAccount({ ...account, password: "short1" }).password).toBeDefined();
    expect(validateAccount({ ...account, password: "lettersonly" }).password).toBeDefined();
    expect(validateAccount({ ...account, password: "12345678" }).password).toBeDefined();
    expect(validateAccount({ ...account, password: "a1" + "é".repeat(36) }).password).toBeDefined(); // 74 bytes
  });
});

describe("business step", () => {
  it("uses the Business information rules", () => {
    expect(validateBusinessStep(business)).toEqual({});
    expect(Object.keys(validateBusinessStep({ ...business, phone: "12", name: "K" })).sort()).toEqual(["name", "phone"]);
  });
});

describe("invites", () => {
  const list = [{ email: "rina@kirana.test", role: "crew" as const }];
  it("refuses a bad email, yourself and a repeat", () => {
    expect(inviteError("rina@", account.email, list)).toBe(SETUP_MSG.inviteEmail);
    expect(inviteError(" AYU@kirana.test ", account.email, list)).toBe(SETUP_MSG.inviteYou);
    expect(inviteError("Rina@Kirana.test", account.email, list)).toBe(SETUP_MSG.inviteTwice);
    expect(inviteError("bayu@kirana.test", account.email, list)).toBeNull();
  });
  it("the server's check covers every field and role", () => {
    expect(validateSetup({ account, business, invites: list })).toEqual([]);
    expect(validateSetup({ account, business, invites: [{ email: "x@y.test", role: "owner" as never }] })).toEqual(["invites"]);
    expect(validateSetup({ account: { ...account, password: "x" }, business, invites: [] })).toEqual(["account.password"]);
  });
});

describe("3-month demo", () => {
  it("ends the day before the same date 3 months on", () => {
    expect(demoEnds("2026-12-07")).toBe("2027-03-06");
    expect(demoEnds("2026-12-03")).toBe("2027-03-02");
  });
  it("month ends clamp like Postgres", () => {
    expect(demoEnds("2026-11-30")).toBe("2027-02-27"); // 30 Nov + 3 months = 28 Feb, − 1 day
    expect(demoEnds("2027-01-31")).toBe("2027-04-29"); // 30 Apr − 1 day
  });
  it("formats as the Ready screen does", () => expect(formatDemoDate("2027-03-02")).toBe("2 Mar 2027"));
});

describe("initials", () => {
  it("from names and emails", () => {
    expect(initials("Ayu Lestari")).toBe("AL");
    expect(initials("rina.putri@kirana.test")).toBe("RP");
    expect(initials("Dimas")).toBe("DI");
  });
});

describe("email templates", () => {
  const tpl = (n: string) => readFileSync(join(import.meta.dirname, "..", "..", "emails", `${n}.html`), "utf8");
  const base = { email: "rina@kirana.test", siteUrl: "https://cir.example" };

  it("invite: fills every placeholder, escapes values, picks the role's lines", () => {
    const html = render(tpl("invite-crew"), { ...base, data: { workspace_name: "Kirana <Wedding>", invited_by: "Ayu", role: "crew", invite_url: "https://cir.example/invite?token=abc" } });
    expect(html).not.toMatch(/\{\{/);
    expect(html).toContain("Kirana &lt;Wedding&gt;");
    expect(html).toContain("Crew · view only");
    expect(html).not.toContain("Admin · full access");
    expect(html).toContain('href="https://cir.example/invite?token=abc"');
    expect(html).not.toContain("<!--"); // the repo's notes stay out of the inbox
  });
  it("invite: admin wording for an invited admin", () => {
    const html = render(tpl("invite-crew"), { ...base, data: { workspace_name: "K", invited_by: "Ayu", role: "admin", invite_url: "u" } });
    expect(html).toContain("Admin · full access");
    expect(html).toContain("As an admin you can");
  });
  it("admin: workspace, demo end and the login link", () => {
    const html = render(tpl("workspace-created-admin"), { email: "ayu@kirana.test", siteUrl: "https://cir.example", data: { display_name: "Ayu", workspace_name: "Kirana Wedding", demo_ends: "2 Mar 2027" } });
    expect(html).not.toMatch(/\{\{/);
    expect(html).toContain("2 Mar 2027");
    expect(html).toContain('href="https://cir.example/login"');
    expect(toText(html)).toMatch(/Open CIR: https:\/\/cir\.example\/login/);
  });
  it("an unknown placeholder fails loudly", () => {
    expect(() => render("{{ .Data.nope }}", { ...base, data: {} })).toThrow(/unknown placeholder/);
  });
});

describe("rate limit", () => {
  beforeEach(resetRateLimits);
  it("allows `limit` calls per window, then refuses until it resets", () => {
    for (let i = 0; i < 5; i++) expect(take("ip", 5, 1000, 0)).toBe(true);
    expect(take("ip", 5, 1000, 999)).toBe(false);
    expect(take("other", 5, 1000, 999)).toBe(true);
    expect(take("ip", 5, 1000, 1000)).toBe(true);
  });
});
