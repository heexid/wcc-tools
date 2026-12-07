import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { resetDb, sql } from "./db";

// Invoice PDFs on local Supabase (PRD US-10): rendered in the browser on every download, never stored (2026-12-07).
test.beforeAll(() => resetDb());

const ADMIN = { email: "bs-moment@email.com", password: "bsmoment26" };
async function signIn(page: Page, email = ADMIN.email, password = ADMIN.password) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Login" }).click();
  await expect(page).toHaveURL(/\/bookings$/);
}
const pdfText = (file: string) => execFileSync("node", [join(process.cwd(), "tests/e2e-supabase/pdf-text.mjs"), file], { encoding: "utf8" });
const storedPdfs = () => Number(sql("select count(*) from storage.objects where bucket_id = 'invoices'"));
const pdfPaths = () => Number(sql("select count(*) from invoices where pdf_path is not null"));

async function downloadFromSheet(page: Page, ref: string, number: string) {
  await page.goto(`/bookings?booking=${ref}`);
  const [d] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByRole("dialog", { name: "Booking detail" }).getByRole("button", { name: `Download PDF (${number})` }).click(),
  ]);
  return { name: d.suggestedFilename(), text: pdfText(await d.path()) };
}

test("download: rendered from the snapshot, nothing stored; an invoice from before 022 prints today's business", async ({ page }) => {
  await signIn(page);
  const first = await downloadFromSheet(page, "BK-2026-0142", "INV-2026-0187");
  expect(first.name).toBe("INV-2026-0187_sari-wulandari.pdf");
  for (const s of ["INV-2026-0187", "Sari Wulandari", "BK-2026-0142", "Rp 3.000.000", "Bank BCA", "bs.moment"]) expect(first.text).toContain(s);
  expect(storedPdfs()).toBe(0);
  expect(pdfPaths()).toBe(0);

  // The seed's snapshots have no "logo" key (issued before 022) → the business block is today's.
  sql("update workspace_settings set business_name = 'Studio Baru'");
  const changed = await downloadFromSheet(page, "BK-2026-0142", "INV-2026-0187");
  expect(changed.text).toContain("Studio Baru");
  expect(changed.text).toContain("Rp 3.000.000"); // figures are the snapshot's
  sql("update workspace_settings set business_name = 'bs.moment'");
  const again = await downloadFromSheet(page, "BK-2026-0142", "INV-2026-0187");
  expect(again.text).toBe(first.text); // re-rendered each time, identical for the same data
  expect(storedPdfs()).toBe(0);
});

test("F19 · the PDF header carries the snapshot's event details (Bill to | Event)", async ({ page }) => {
  await signIn(page);
  const { text } = await downloadFromSheet(page, "BK-2026-0142", "INV-2026-0187"); // 0201 must stay unrendered for the integrity test
  for (const s of ["Bill to", "Event", "Wedding · Sari & Dimas", "Thu, 12 Nov 2026 · 08:00", "Hotel Mulia Senayan", "Notes: Akad 08:00"]) expect(text).toContain(s);
  expect(text).not.toContain("From");
});

test("a new invoice keeps the business it was issued with; a later change only reaches new invoices", async ({ page }) => {
  await signIn(page);
  await page.goto("/bookings/BK-2026-0144/edit"); // Draft, no invoices
  await page.getByRole("region", { name: "Invoices" }).getByRole("button", { name: "Create invoice" }).click();
  const m = page.getByRole("dialog", { name: "New invoice #1" });
  await m.getByLabel("DP percentage").fill("50");
  await m.getByRole("button", { name: /Confirm & generate invoice/ }).click();
  await expect(page.getByRole("region", { name: "Invoices" }).getByRole("article")).toHaveCount(1);
  const number = sql("select i.number from invoices i join bookings b on b.id = i.booking_id where b.ref = 'BK-2026-0144'");
  expect(sql(`select (snapshot -> 'business') ? 'logo' from invoices where number = '${number}'`)).toBe("t"); // 022

  sql("update workspace_settings set business_name = 'Studio Baru', business_address = 'Jl. Baru No. 1'");
  try {
    const { text } = await downloadFromSheet(page, "BK-2026-0144", number);
    expect(text).toContain(number);
    expect(text).toContain("Jl. Rawa Mangun No. 12, Jakarta Timur");
    expect(text).not.toContain("Studio Baru");
    expect(text).not.toContain("Jl. Baru No. 1");
  } finally {
    sql("update workspace_settings set business_name = 'bs.moment', business_address = 'Jl. Rawa Mangun No. 12, Jakarta Timur'");
  }
  expect(storedPdfs()).toBe(0);
  expect(pdfPaths()).toBe(0);
});

test("who: a crew can download (RLS read in the browser)", async ({ page }) => {
  await signIn(page, "crew@bs-moment.test", "crewview26");
  const crew = await downloadFromSheet(page, "BK-2026-0142", "INV-2026-0187");
  expect(crew.text).toContain("INV-2026-0187");
});

test("integrity: a snapshot that no longer matches its hash is refused → dialog 37, invoice untouched", async ({ page }) => {
  // Simulate tampering (the append-only guard has to be switched off to even try).
  sql("alter table invoices disable trigger invoices_append_only; update invoices set snapshot = jsonb_set(snapshot, '{amount}', '1') where number = 'INV-2026-0201'; alter table invoices enable trigger invoices_append_only;");
  await signIn(page);
  await page.goto("/bookings?booking=BK-2026-0142");
  await page.getByRole("dialog", { name: "Booking detail" }).getByRole("button", { name: "Download PDF (INV-2026-0201)" }).click();
  await expect(page.getByRole("alertdialog").or(page.getByRole("dialog", { name: /Couldn.t generate the invoice PDF/ }))).toContainText("Couldn’t generate the invoice PDF");
  expect(pdfPaths()).toBe(0);
});
