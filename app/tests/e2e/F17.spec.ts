import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/session";
import { fillSari, pickPayment } from "../helpers/bookingForm";
import { openEdit } from "../helpers/editBooking";

// F17 — Payment instruction, picked from the library (PAYMENT-INSTRUCTIONS-PLAN, Figma Bookings lane K: K1 Empty →
// K2 dropdown → K3 filled · K4 required · K6/K7 Add in a new tab · K8 Off kept), the detail sheet's Payment row and
// the canceled full page (read-only card). The per-booking edit modal is gone (decision D3).

test.beforeEach(async ({ page }) => signIn(page));

const trigger = (p: Page) => p.getByRole("main").getByRole("button", { name: /^Payment instruction \(required\)/ });
const list = (p: Page) => p.getByRole("dialog", { name: "Payment instructions" });
const sheet = (p: Page) => p.getByRole("dialog", { name: "Booking detail" });

test("lane K · K1 empty → K2 only On instructions → K3 filled", async ({ page }) => {
  await page.goto("/bookings/new");
  const others = page.getByRole("main").getByRole("region", { name: "Others" });
  await expect(others.getByRole("button", { name: /^Payment instruction/ })).toContainText("Choose payment instruction");
  await trigger(page).click();
  await expect(list(page).getByRole("option")).toHaveCount(2); // BCA + Mandiri; BNI is Off
  await expect(list(page)).not.toContainText("Bank BNI");
  await expect(list(page).getByRole("link", { name: /Add payment instruction/ })).toHaveAttribute("href", "/payment-instructions?new=1");
  await expect(list(page).getByRole("link", { name: /Manage/ })).toHaveAttribute("target", "_blank");
  await list(page).getByRole("option", { name: /Bank Mandiri/ }).click();
  await expect(list(page)).toHaveCount(0);
  await expect(trigger(page)).toContainText("1370012345678 · a.n. bs.moment Studio");
});

test("lane K · K4: a new booking can't be saved without one", async ({ page }) => {
  await page.goto("/bookings/new");
  await fillSari(page, { payment: false });
  await page.getByRole("button", { name: "Save booking" }).first().click();
  await expect(page.getByRole("main")).toContainText("Choose a payment instruction");
  await expect(page).toHaveURL(/\/bookings\/new/);
  await pickPayment(page, "Bank BCA");
  await expect(page.getByRole("main")).not.toContainText("Choose a payment instruction");
});

test("saved with the booking: the detail sheet shows the picked account", async ({ page }) => {
  await page.goto("/bookings/new");
  await fillSari(page, { payment: false });
  await pickPayment(page, "Bank Mandiri");
  await page.getByRole("button", { name: "Save booking" }).first().click();
  await expect(page).toHaveURL(/\/bookings\/[^/]+\/edit$/);
  await page.reload();
  await expect(trigger(page)).toContainText("Bank Mandiri");
  const id = page.url().match(/\/bookings\/([^/]+)\/edit/)![1];
  await page.goto(`/bookings?booking=${id}`);
  await expect(sheet(page)).toContainText(/Payment\s*Bank Mandiri · 1370012345678 · a\.n\. bs\.moment Studio/);
});

test("lane K · K6/K7: an instruction added in the other tab is picked here", async ({ page, context }) => {
  await page.goto("/bookings/new");
  await trigger(page).click();
  const [tab] = await Promise.all([context.waitForEvent("page"), list(page).getByRole("link", { name: /Add payment instruction/ }).click()]);
  await expect(tab).toHaveURL(/\/payment-instructions/);
  const modal = tab.getByRole("dialog", { name: "New payment instruction" });
  await modal.getByLabel("Payment receipt name").fill("Bank Jago");
  await modal.getByLabel("Account number").fill("100200300");
  await modal.getByLabel("Account name").fill("bs.moment Ops");
  await modal.getByRole("button", { name: "Create" }).click();
  await expect(modal).toHaveCount(0);
  await page.bringToFront();
  await expect(trigger(page)).toContainText("Bank Jago");
});

test("edit booking: re-picking is a change the leave guard names", async ({ page }) => {
  await openEdit(page, "seed");
  await expect(trigger(page)).toContainText("Bank BCA");
  await pickPayment(page, "Bank Mandiri");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await page.getByRole("button", { name: "Back to bookings" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("You changed the payment instruction.");
});

test("lane K · K8: a booking keeps an instruction turned Off, tagged Off", async ({ page }) => {
  await openEdit(page, "seed");
  await page.goto("/payment-instructions");
  await page.getByRole("switch", { name: /Bank BCA/ }).click();
  await expect(page.getByRole("switch", { name: /Bank BCA/ })).not.toBeChecked();
  await page.goto("/bookings/BK-2026-0142/edit"); // no ?fixture=: keep the library change
  await expect(trigger(page)).toContainText("Off");
  await expect(trigger(page)).toContainText("1234567890 · a.n. bs.moment Studio");
});

test("detail sheet: every booking has a Payment row under Package", async ({ page }) => {
  await page.goto("/bookings?fixture=seed&booking=BK-2026-0142");
  await expect(sheet(page)).toContainText(/Package[\s\S]*Payment\s*Bank BCA · 1234567890 · a\.n\. bs\.moment Studio/);
});

test("canceled full page: the card is read-only", async ({ page }) => {
  await page.goto("/bookings/BK-2026-0142?fixture=screen-35");
  const card = page.getByRole("main").getByRole("group", { name: "Payment instruction" });
  await expect(card).toContainText("Bank BCA");
  await expect(card.getByRole("button")).toHaveCount(0);
});
