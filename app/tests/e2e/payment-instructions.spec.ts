import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/session";

// Payment instructions page (PAYMENT-INSTRUCTIONS-PLAN, Figma lane P: P01 list · P02/P03 create/edit · P05 duplicate ·
// P06 last On · P08 no match · P09 crew read-only). No delete anywhere (decision D1).

test.beforeEach(async ({ page }) => signIn(page));

const table = (p: Page) => p.getByRole("table", { name: "Payment instructions" });
const sw = (p: Page, name: RegExp) => p.getByRole("switch", { name });

test("P01 · lists every instruction with its bookings and status; the launcher has the tile", async ({ page }) => {
  await page.goto("/bookings");
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("dialog", { name: "App launcher" }).getByRole("button", { name: "Payments", exact: true }).click();
  await expect(page).toHaveURL(/\/payment-instructions$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Payment instructions");
  await expect(table(page).getByRole("row")).toHaveCount(4); // header + 3
  await expect(table(page)).toContainText("40 bookings");
  await expect(sw(page, /Bank BNI/)).not.toBeChecked();
  await expect(page.getByText("Showing 3 payment instructions · 2 On")).toBeVisible();
  await expect(page.getByRole("button", { name: /Delete/ })).toHaveCount(0);
});

test("P02 · ?new=1 opens the create modal; P05 a bank + number already On is refused", async ({ page }) => {
  await page.goto("/payment-instructions?new=1");
  const modal = page.getByRole("dialog", { name: "New payment instruction" });
  await modal.getByLabel("Payment receipt name").fill("bank bca");
  await modal.getByLabel("Account number").fill("1234567890");
  await modal.getByLabel("Account name").fill("Another");
  await modal.getByRole("button", { name: "Create" }).click();
  await expect(modal).toContainText("This account is already in the list");
  await modal.getByLabel("Account number").fill("99887766");
  await modal.getByRole("button", { name: "Create" }).click();
  await expect(modal).toHaveCount(0);
  await expect(table(page)).toContainText("99887766");
  await expect(page).toHaveURL(/\/payment-instructions$/);
});

test("P03 · editing an account in use says what changes", async ({ page }) => {
  await page.goto("/payment-instructions");
  await page.getByRole("button", { name: /Edit Bank BCA/ }).click();
  const modal = page.getByRole("dialog", { name: "Edit payment instruction" });
  await expect(modal).toContainText("Used in 40 bookings");
  await modal.getByLabel("Account name").fill("bs.moment Studio Baru");
  await modal.getByRole("button", { name: "Save" }).click();
  await expect(modal).toHaveCount(0);
  await expect(table(page)).toContainText("a.n. bs.moment Studio Baru");
});

test("Off hides, On again; P06 the last On one asks first", async ({ page }) => {
  await page.goto("/payment-instructions");
  await sw(page, /Bank Mandiri/).click();
  await expect(sw(page, /Bank Mandiri/)).not.toBeChecked();
  await sw(page, /Bank BCA/).click();
  const dlg = page.getByRole("alertdialog");
  await expect(dlg).toContainText("Turn off “Bank BCA”?");
  await dlg.getByRole("button", { name: "Keep it On" }).click();
  await expect(sw(page, /Bank BCA/)).toBeChecked();
});

test("P08 · search by number or name; no match", async ({ page }) => {
  await page.goto("/payment-instructions");
  await page.getByLabel("Search payment instruction").fill("budi");
  await expect(table(page).getByRole("row")).toHaveCount(2);
  await page.getByLabel("Search payment instruction").fill("zzz");
  await expect(page.getByText("No payment instructions match “zzz”")).toBeVisible();
});

test("P09 · crew see the list read-only", async ({ page }) => {
  await page.goto("/dev/role");
  await page.getByRole("button", { name: "Crew" }).click();
  await expect(page.getByRole("status")).toContainText("Crew");
  await page.goto("/payment-instructions?new=1");
  await expect(page.getByText("Only admins can add, edit or turn them On/Off.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /New payment instruction|Edit / })).toHaveCount(0);
  await expect(sw(page, /Bank BCA/)).toBeDisabled();
});
