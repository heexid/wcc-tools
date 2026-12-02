import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/session";

// F20 — show / hide the Booking rail (Figma: DS "Booking rail" + "Booking rail tooltip", Bookings lane J,
// mobile MR1 / MR2). Desktop: ⊟ ↔ 72 strip, remembered on this device. Tablet: strip, full rail as an overlay.
// Mobile: ⊟ button by the title opens the rail's content in a bottom sheet.

const AXE = require.resolve("axe-core/axe.min.js");
const rail = (p: Page) => p.getByRole("complementary", { name: "Upcoming and insights" });
const hide = (p: Page) => p.getByRole("button", { name: "Hide rail" });
const strip = (p: Page) => p.getByRole("button", { name: /^Show rail/ });

/** Scoped to the rail / overlay, without the Upcoming item and Insight cards: their badge / timestamp contrast is pre-existing (same
 *  failure on the untouched desktop rail) and tracked by the page sweep, F17-a11y. Covers ⊟, the strip and its counts. */
async function audit(page: Page, selector: string) {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async (sel) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = await (window as any).axe.run({ include: [sel], exclude: [`${sel} li`, `${sel} article`] }, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return r.violations.map((v: any) => `${v.id}[${v.impact}]×${v.nodes.length} e.g. ${v.nodes[0].target.join(" ").slice(0, 90)}`);
  }, selector);
}
const tooltip = (p: Page) => p.locator("[role=tooltip][data-state=open]");

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test.describe("desktop (1440)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/bookings");
    await expect(rail(page).getByRole("listitem").first()).toBeVisible();
  });

  test("⊟ collapses to a 72 strip, the content widens, focus moves to the strip (J1 → J2)", async ({ page }) => {
    const before = (await page.getByRole("main").boundingBox())!.width;
    expect((await rail(page).boundingBox())!.width).toBe(352);
    await hide(page).click();
    await expect(strip(page)).toBeFocused();
    expect((await rail(page).boundingBox())!.width).toBe(72);
    expect((await page.getByRole("main").boundingBox())!.width).toBe(before + 280);
    await expect(rail(page).getByText("See all in table")).toHaveCount(0);
    await expect(strip(page)).toHaveAttribute("aria-label", /^Show rail · \d+ upcoming bookings? · \d+ (needs|need) attention$/);
  });

  test("hovering a strip icon shows a one-line tooltip and never expands (J3)", async ({ page }) => {
    await hide(page).click();
    await rail(page).locator("[data-rail-count=upcoming]").hover();
    await expect(tooltip(page)).toHaveText(/^\d+ upcoming bookings?$/);
    await rail(page).locator("[data-rail-count=attention]").hover();
    await expect(tooltip(page)).toHaveText(/^\d+ (needs|need) attention$/);
    await expect(strip(page)).toBeVisible();
    await expect(hide(page)).toHaveCount(0);
  });

  test("tooltip sits to the left of the strip", async ({ page }) => {
    await hide(page).click();
    const icon = rail(page).locator("[data-rail-count=upcoming]");
    await icon.hover();
    const tip = (await tooltip(page).boundingBox())!;
    const box = (await icon.boundingBox())!;
    expect(tip.x + tip.width).toBeLessThanOrEqual(box.x);
  });

  test("clicking anywhere on the strip expands it; focus returns to ⊟ (J4)", async ({ page }) => {
    await hide(page).click();
    const box = (await rail(page).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + 600); // empty space below the icons
    await expect(hide(page)).toBeFocused();
    expect((await rail(page).boundingBox())!.width).toBe(352);
  });

  test("the choice is remembered on this device (reload)", async ({ page }) => {
    await hide(page).click();
    await page.reload();
    await expect(strip(page)).toBeVisible();
    await strip(page).click();
    await page.reload();
    await expect(hide(page)).toBeVisible();
  });

  test("the rail sits flush with the right edge (no workspace margin)", async ({ page }) => {
    const r = (await rail(page).boundingBox())!;
    expect(r.x + r.width).toBeGreaterThanOrEqual(1440 - 1); // inside the 1px workspace border
    await hide(page).click();
    const s2 = (await rail(page).boundingBox())!;
    expect(s2.x + s2.width).toBeGreaterThanOrEqual(1440 - 1);
  });

  test("keyboard: Enter on ⊟ collapses, Enter on the strip expands", async ({ page }) => {
    await hide(page).focus();
    await page.keyboard.press("Enter");
    await expect(strip(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(hide(page)).toBeFocused();
  });

  test("expanded rail (with ⊟): no axe violations", async ({ page }) => {
    expect(await audit(page, 'aside[aria-label="Upcoming and insights"]')).toEqual([]);
  });

  test("collapsed rail: no axe violations", async ({ page }) => {
    await hide(page).click();
    expect(await audit(page, 'aside[aria-label="Upcoming and insights"]')).toEqual([]);
  });
});

test.describe("tablet (1024)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto("/bookings");
  });

  test("always the strip; clicking opens the full rail over the content, Esc closes back to the strip", async ({ page }) => {
    await expect(strip(page)).toBeVisible();
    expect((await rail(page).boundingBox())!.width).toBe(72);
    const mainWidth = (await page.getByRole("main").boundingBox())!.width;
    await strip(page).click();
    const overlay = page.getByRole("dialog", { name: "Upcoming and insights" });
    await expect(overlay.getByRole("button", { name: "See all in table" })).toBeVisible();
    await expect(overlay.getByRole("button", { name: "Hide rail" })).toBeFocused();
    expect((await overlay.boundingBox())!.width).toBe(352);
    expect((await page.getByRole("main").boundingBox())!.width).toBe(mainWidth); // over, not pushing
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running")); // the sheet's fade
    expect(await audit(page, '[role=dialog][aria-label="Upcoming and insights"]')).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(overlay).toHaveCount(0);
    await expect(strip(page)).toBeFocused();
  });

  test("⊟ in the overlay closes it; an item opens the booking and closes the overlay", async ({ page }) => {
    await strip(page).click();
    const overlay = page.getByRole("dialog", { name: "Upcoming and insights" });
    await overlay.getByRole("button", { name: "Hide rail" }).click();
    await expect(overlay).toHaveCount(0);
    await strip(page).click();
    await overlay.getByRole("listitem").first().getByRole("button").click();
    await expect(page).toHaveURL(/booking=/);
    await expect(overlay).toHaveCount(0);
  });

  test("a remembered desktop 'collapsed' doesn't matter here, and tablet never writes it", async ({ page }) => {
    await strip(page).click();
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => localStorage.getItem("cir:booking-rail"))).toBeNull();
  });
});

test.describe("mobile (390)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/bookings");
  });

  test("⊟ at the right of the title row opens the Upcoming sheet (MR1 → MR2)", async ({ page }) => {
    const btn = page.getByRole("main").getByRole("button", { name: /^Upcoming · \d+ upcoming bookings?, \d+ (needs|need) attention$/ });
    await expect(btn).toBeVisible();
    const b = (await btn.boundingBox())!;
    const h1 = (await page.getByRole("heading", { name: "Bookings", level: 1 }).boundingBox())!;
    expect(b).toMatchObject({ width: 44, height: 44 });
    expect(b.x + b.width).toBe(390 - 16); // right margin
    expect(b.x).toBeGreaterThan(h1.x + h1.width);
    await btn.click();
    const sheet = page.getByRole("dialog", { name: "Upcoming · next 7 days" });
    await expect(sheet.getByRole("listitem").first()).toBeVisible();
    await expect(sheet.getByRole("button", { name: "See all in table" })).toBeVisible();
    await sheet.getByRole("listitem").first().getByRole("button").click();
    await expect(page).toHaveURL(/booking=/);
    await expect(sheet).toHaveCount(0);
  });
});

test.describe("desktop motion (reduced motion off)", () => {
  test.use({ reducedMotion: "no-preference" });

  test("the edge slides: the full rail stays while closing, then the strip; opening reveals it again", async ({ page }) => {
    await page.goto("/bookings");
    await expect(rail(page).getByRole("listitem").first()).toBeVisible();
    await page.waitForTimeout(700); // arrival cascade
    // Sample the rail's width every frame for 500ms after the click (in the page, so load can't skew it).
    const sample = (selector: string) =>
      page.evaluate(async (sel) => {
        const el = document.querySelector('aside[aria-label="Upcoming and insights"]') as HTMLElement;
        const widths: number[] = [];
        let fullRailWhileNarrow = false;
        (document.querySelector(sel) as HTMLElement).click();
        const t0 = performance.now();
        await new Promise<void>((done) => {
          const tick = () => {
            const w = el.getBoundingClientRect().width;
            widths.push(w);
            if (w < 300 && w > 80 && el.querySelector('[aria-label="Hide rail"]')) fullRailWhileNarrow = true;
            if (performance.now() - t0 < 500) requestAnimationFrame(tick);
            else done();
          };
          requestAnimationFrame(tick);
        });
        return { widths, fullRailWhileNarrow };
      }, selector);
    const closing = await sample('aside[aria-label="Upcoming and insights"] [aria-label="Hide rail"]');
    expect(closing.widths.some((w) => w > 80 && w < 340)).toBe(true); // in between: it slid
    expect(closing.fullRailWhileNarrow).toBe(true); // the full rail rides the edge in, clipped
    expect(closing.widths.at(-1)).toBe(72);
    await expect(strip(page)).toBeFocused();
    const opening = await sample('aside[aria-label="Upcoming and insights"] button[aria-label^="Show rail"]');
    expect(opening.widths.some((w) => w > 80 && w < 340)).toBe(true);
    expect(opening.widths.at(-1)).toBe(352);
    await expect(hide(page)).toBeFocused();
  });

  test("no animation on load: a remembered collapsed rail starts at 72", async ({ page }) => {
    await page.goto("/bookings");
    await hide(page).click();
    await expect(strip(page)).toBeVisible();
    await page.reload();
    await expect(strip(page)).toBeVisible();
    expect((await rail(page).boundingBox())!.width).toBe(72);
  });
});
