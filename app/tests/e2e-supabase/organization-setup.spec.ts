import { createHash, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";

// Organization Setup on the real stack (ORGANIZATION-SETUP-PLAN OS5): sign-up → Ready → Welcome → Bookings, and an
// invite link → Create password → Login → Bookings. Doesn't reset the database: every run uses fresh emails, so it can
// run on its own against a local stack that holds other data (`npm run e2e:supabase -- organization-setup`).
const run = `${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

test("sign-up creates a signed-in workspace: Ready → Welcome → empty Bookings", async ({ page }) => {
  const email = `admin-${run}@example.test`;
  await page.goto("/get-started");
  const f = (l: string) => page.getByLabel(l, { exact: true }).filter({ visible: true });
  await f("Full name").fill("Ayu Lestari");
  await f("Email").fill(email);
  await f("Password").fill("secret123");
  await page.getByRole("button", { name: "Continue" }).click();
  await f("Business name").fill(`Kirana ${run}`);
  await f("Business phone").fill("+62 21-555-0100");
  await f("Address").fill("Jl. Kemang Raya No. 12");
  await page.getByRole("button", { name: "Continue" }).click();
  await f("Email").fill(`crew-${run}@example.test`);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: `Kirana ${run} is ready` })).toBeVisible();

  await page.getByRole("button", { name: "Add your bank account" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Payment receipt name").fill("Bank BCA");
  await d.getByLabel("Account number").fill("1234567890");
  await d.getByLabel("Account name").fill("Ayu Lestari");
  await d.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Bank BCA · 1234567890")).toBeVisible();

  await page.getByRole("link", { name: "Open CIR" }).click();
  await expect(page.getByRole("heading", { name: "Welcome to CIR, Ayu" })).toBeVisible();
  await page.getByRole("button", { name: "Go to Bookings now" }).click();
  await expect(page).toHaveURL(/\/bookings/);

  // The same email can't start a second workspace.
  await page.context().clearCookies();
  await page.goto("/get-started"); // Open CIR cleared the draft: a fresh setup
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await f("Full name").fill("Someone Else");
  await f("Email").fill(email);
  await f("Password").fill("secret123");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("This email already has a CIR account")).toBeVisible();
});

test("an invite link works once: Create password → Login → Bookings; again → “already used”", async ({ page }) => {
  test.skip(!SERVICE, "needs SUPABASE_SERVICE_ROLE_KEY");
  const token = randomBytes(32).toString("base64url");
  const invitee = `invitee-${run}@example.test`;
  const r = await fetch(`${URL}/rest/v1/rpc/provision_workspace`, {
    method: "POST",
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      p: {
        admin: { name: "Owner Person", email: `owner-${run}@example.test`, password: "secret123" },
        business: { name: `Invite ${run}`, phone: "+62 21-555-0100", address: "Jl. Test", email: `owner-${run}@example.test` },
        invites: [{ email: invitee, role: "crew", tokenHash: createHash("sha256").update(token).digest("hex") }],
      },
    }),
  });
  expect(r.ok).toBe(true);

  await page.goto(`/invite?token=${token}`);
  await expect(page.getByRole("heading", { name: "Create your password" })).toBeVisible();
  await expect(page).toHaveURL(/\/invite$/);
  const f = (l: string) => page.getByLabel(l, { exact: true }).filter({ visible: true });
  await f("Full name").fill("Rina Putri");
  await f("Password").fill("photo2026");
  await f("Confirm password").fill("photo2026");
  await page.getByRole("button", { name: "Create password" }).click();
  await expect(page).toHaveURL(/\/login\?invited=1/);
  await expect(page.getByRole("status").filter({ visible: true })).toHaveText("Password created. Log in with your new password");
  await expect(f("Email")).toHaveValue(invitee);
  await f("Password").fill("photo2026");
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page).toHaveURL(/\/bookings/);

  await page.context().clearCookies();
  await page.goto(`/invite?token=${token}`);
  await expect(page).toHaveURL(/\/login\?used=1$/);
  await expect(page.getByRole("status").filter({ visible: true })).toHaveText("This link was already used. Log in with your password");
});
