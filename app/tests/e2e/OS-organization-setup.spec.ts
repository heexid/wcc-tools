import { expect, test, type Page } from "@playwright/test";

// OS — Organization Setup (ORGANIZATION-SETUP-PLAN US-OS1–OS7, Figma Workspace Onboarding).
// Mock data source: the new workspace replaces the browser's demo data; /invite?token=mock is an open invite.
test.beforeEach(async ({ page }) => {
  await page.goto("/dev/reset");
  await page.getByRole("button", { name: "Reset prototype data" }).click();
  await page.evaluate(() => sessionStorage.clear());
});

const AXE = require.resolve("axe-core/axe.min.js");
async function audit(page: Page) {
  // Measure settled colours: an entrance fade or colour transition in flight reads as low contrast.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async (): Promise<string[]> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = await (window as any).axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return r.violations.map((v: any) => `${v.id}[${v.impact}]×${v.nodes.length} e.g. ${v.nodes[0].target.join(" ").slice(0, 90)}`);
  });
}

const visible = (p: Page, label: string) => p.getByLabel(label, { exact: true }).filter({ visible: true });

async function account(page: Page, email = "ayu@kirana.test") {
  await page.goto("/get-started");
  await visible(page, "Full name").fill("Ayu Lestari");
  await visible(page, "Email").fill(email);
  await visible(page, "Password").fill("secret123");
}

test("happy path: account → business → team → ready → welcome → bookings", async ({ page }) => {
  await account(page);
  await expect(page.getByRole("progressbar")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { name: "About your business" })).toBeFocused();
  await expect(visible(page, "Business email")).toHaveValue("ayu@kirana.test"); // prefilled from the account
  await visible(page, "Business name").fill("Kirana Wedding");
  await visible(page, "Business phone").fill("+62 21-555-0100");
  await visible(page, "Address").fill("Jl. Kemang Raya No. 12, Jakarta");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { name: "Invite your team" })).toBeVisible();
  await expect(page.getByText("Ayu Lestari (you)")).toBeVisible();
  await visible(page, "Email").fill("rina@kirana.test");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "rina@kirana.test" })).toContainText("Invite ready");
  await visible(page, "Email").fill("ayu@kirana.test");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("That’s your email. You’re already the admin")).toBeVisible();
  await page.getByRole("button", { name: "Create workspace" }).click();

  await expect(page.getByRole("heading", { name: "Kirana Wedding is ready" })).toBeVisible();
  await expect(page.getByText("Your 3-month demo runs until 9 Feb 2027")).toBeVisible(); // frozen today 2026-11-10

  await page.getByRole("button", { name: "Add your bank account" }).click();
  const bank = page.getByRole("dialog");
  await bank.getByLabel("Payment receipt name").fill("Bank BCA");
  await bank.getByLabel("Account number").fill("1234567890");
  await bank.getByLabel("Account name").fill("Ayu Lestari");
  await bank.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Bank BCA · 1234567890")).toBeVisible();

  await page.getByRole("button", { name: "Add your packages" }).click();
  const pkg = page.getByRole("dialog");
  await pkg.getByLabel("Package name").fill("Basic Package");
  await pkg.getByLabel("Price").fill("5000000");
  await pkg.getByRole("button", { name: "Create package" }).click();
  await expect(page.getByText("1 package · Basic Package")).toBeVisible();

  await page.getByRole("link", { name: "Open CIR" }).click();
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole("heading", { name: "Welcome to CIR, Ayu" })).toBeVisible();
  await expect(page).toHaveURL(/\/bookings/, { timeout: 8000 }); // reduced motion: 3 s
});

test("Continue waits for valid fields; errors show on blur", async ({ page }) => {
  await page.goto("/get-started");
  await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
  await visible(page, "Full name").fill("A");
  await visible(page, "Email").focus();
  await expect(page.getByText("Enter your full name, 2–50 characters")).toBeVisible();
  await visible(page, "Full name").fill("Ayu Lestari");
  await visible(page, "Email").fill("ayu@kirana.test");
  await visible(page, "Password").fill("lettersonly");
  await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
  await visible(page, "Password").fill("letters1only");
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
});

test("an email with an account can't sign up again", async ({ page }) => {
  await account(page, "bs-moment@email.com");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("This email already has a CIR account")).toBeVisible();
  await expect(page.getByRole("link", { name: "Log in instead" })).toHaveAttribute("href", "/login?email=bs-moment%40email.com");
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
});

test("a failed create keeps everything and offers Try again", async ({ page }) => {
  await account(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await visible(page, "Business name").fill("Kirana Wedding");
  await visible(page, "Business phone").fill("+62 21-555-0100");
  await visible(page, "Address").fill("Jl. Kemang Raya No. 12");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.goto("/get-started?fail=createWorkspace");
  // The draft (not the password) survives the reload: back to the first step with the fields filled.
  await expect(visible(page, "Full name")).toHaveValue("Ayu Lestari");
  await visible(page, "Password").fill("secret123");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(visible(page, "Business name")).toHaveValue("Kirana Wedding");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("Can’t connect to CIR")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Kirana Wedding is ready" })).toBeVisible();
});

test.describe("invite link", () => {
  test("an open link → Create password → Login with “Password created”", async ({ page }) => {
    await page.goto("/invite?token=mock");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create password");
    await expect(page).toHaveURL(/\/invite$/); // the token leaves the address bar
    await expect(page.getByText("rina@kirana.test")).toBeVisible();
    await page.getByRole("button", { name: "Create password" }).click();
    await expect(page.getByText("Enter your full name, 2–50 characters")).toBeVisible();
    await visible(page, "Full name").fill("Rina Putri");
    await visible(page, "Password").fill("photo2026");
    await visible(page, "Confirm password").fill("photo2025");
    await page.getByRole("button", { name: "Create password" }).click();
    await expect(page.getByText("Passwords don’t match.")).toBeVisible();
    await visible(page, "Confirm password").fill("photo2026");
    await page.getByRole("button", { name: "Create password" }).click();
    await expect(page).toHaveURL(/\/login\?invited=1&email=rina%40kirana\.test$/);
    await expect(page.getByRole("status").filter({ visible: true })).toHaveText("Password created. Log in with your new password");
  });

  test("a used or unknown link → Login with “already used”", async ({ page }) => {
    await page.goto("/invite?token=used-before");
    await expect(page).toHaveURL(/\/login\?used=1$/);
    await expect(page.getByRole("status").filter({ visible: true })).toHaveText("This link was already used. Log in with your password");
  });
});

test.describe("mobile 390", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the wizard fits the width", async ({ page }) => {
    await page.goto("/get-started");
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

// OS6 — WCAG 2.2 AA (axe) on every Organization Setup screen, desktop and phone.
for (const [w, h] of [[1440, 900], [390, 844]] as const) {
  test(`axe: every setup screen at ${w}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    const found: string[] = [];
    const check = async (name: string) => found.push(...(await audit(page)).map((v) => `${name}: ${v}`));
    await account(page);
    await check("OS-1 Account");
    await page.getByRole("button", { name: "Continue" }).click();
    await check("OS-2 Business");
    await visible(page, "Business name").fill("Kirana Wedding");
    await visible(page, "Business phone").fill("+62 21-555-0100");
    await visible(page, "Address").fill("Jl. Kemang Raya No. 12");
    await page.getByRole("button", { name: "Continue" }).click();
    await visible(page, "Email").fill("rina@kirana.test");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await check("OS-3 Team");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await page.getByRole("heading", { name: /is ready/ }).waitFor();
    await check("OS-4 Ready");
    await page.getByRole("button", { name: "Add your bank account" }).click();
    await page.getByRole("dialog").waitFor();
    await check("OS-4c Bank account");
    await page.keyboard.press("Escape");
    await page.goto("/invite?token=mock");
    await page.getByRole("heading", { name: "Create your password" }).waitFor();
    await check("CP1 Create password");
    expect(found).toEqual([]);
  });
}
