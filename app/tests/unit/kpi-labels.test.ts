import { describe, expect, it } from "vitest";
import { kpiLabels } from "@/lib/booking/kpi-labels";

// KPI labels name the month open in the calendar; the year only when it isn't today's year.
describe("kpiLabels", () => {
  it("current month: month name, no year", () => {
    const t = kpiLabels("2026-11", "2026-11-10");
    expect([t.bookings, t.outstanding, t.collected, t.vs]).toEqual(["Bookings on November", "Outstanding balance on November", "Collected on November", "vs October"]);
    expect(t.info).toEqual({
      bookings: "Bookings with a booking date in November 2026",
      outstanding: "Remaining on Partially paid bookings dated in November 2026",
      collected: "Sum of invoices created in November 2026",
    });
  });
  it("another month in the same year", () => {
    expect(kpiLabels("2026-12", "2026-11-10").bookings).toBe("Bookings on December");
  });
  it("another year: the year shows, also on the comparison month", () => {
    const t = kpiLabels("2027-01", "2026-11-10");
    expect([t.bookings, t.vs]).toEqual(["Bookings on January 2027", "vs December"]);
    expect(kpiLabels("2027-02", "2026-11-10").vs).toBe("vs January 2027");
  });
});
