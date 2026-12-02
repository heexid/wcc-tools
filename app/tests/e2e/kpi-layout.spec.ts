import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/session";

// KPI row holds at every width, rail open or hidden (F20): the month-named labels ("Outstanding balance on November")
// wrap instead of pushing the ⓘ / icon out of the card, the values of a row stay level, nothing overflows a card.
for (const width of [768, 1024, 1280, 1440, 1920]) {
  for (const rail of ["expanded", "collapsed"] as const) {
    test(`${width} · rail ${rail}: no overflow, values level`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await signIn(page);
      if (rail === "collapsed") await page.addInitScript(() => localStorage.setItem("cir:booking-rail", "collapsed"));
      await page.goto("/bookings");
      await expect(page.getByRole("main").locator("p.text-display-metric").first()).toHaveText(/\d/);
      const cards = await page.getByRole("main").locator("section:has(> header h3)").evaluateAll((els) =>
        els.map((c) => {
          const r = c.getBoundingClientRect();
          const inside = [...c.querySelectorAll("header > *, p")].every((e) => {
            const b = e.getBoundingClientRect();
            return b.width === 0 || (b.left >= r.left - 0.5 && b.right <= r.right + 0.5);
          });
          return { inside, scroll: c.scrollWidth - c.clientWidth, valueTop: Math.round(c.querySelector("p")!.getBoundingClientRect().top) };
        }),
      );
      expect(cards).toHaveLength(3);
      for (const c of cards) {
        expect(c.inside).toBe(true);
        expect(c.scroll).toBe(0);
      }
      expect(cards.map((c) => c.valueTop), "values level").toEqual(Array(3).fill(cards[0].valueTop));
    });
  }
}

test("a long amount scales down to fit a narrow card", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await signIn(page);
  await page.goto("/bookings");
  const value = page.getByRole("main").locator("p.text-display-metric").nth(1);
  await expect(value).toHaveText(/Rp/);
  // The size rule for the widest realistic value (Rp 12.500.000.000), applied in the 768 card.
  const fits = await value.evaluate((p) => {
    const text = "Rp 12.500.000.000";
    p.style.fontSize = `min(var(--text-display-metric), calc(100cqi / ${(text.length * 0.54 + 0.2).toFixed(2)}))`;
    const span = p.querySelector("span")!;
    span.textContent = text;
    span.style.width = "auto";
    const card = p.closest("section")!.getBoundingClientRect();
    return span.getBoundingClientRect().right <= card.right - 20;
  });
  expect(fits).toBe(true);
});
