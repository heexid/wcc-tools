import { describe, expect, it } from "vitest";
import { monthOfAnchor, openMonth, windowOf } from "@/lib/booking/calendar-window";

const params = (q: string) => new URLSearchParams(q);

// KPIs follow the month that's open in the calendar.
describe("openMonth", () => {
  it("defaults to today's month", () => {
    expect(openMonth(params(""), "2026-12-02")).toBe("2026-12");
  });
  it("reads the anchor from date=", () => {
    expect(openMonth(params("date=2026-11-20"), "2026-12-02")).toBe("2026-11");
    expect(openMonth(params("date=2027-01-05&view=day"), "2026-12-02")).toBe("2027-01");
  });
  it("ignores a malformed date", () => {
    expect(openMonth(params("date=nope"), "2026-12-02")).toBe("2026-12");
  });
  it("month view: the anchor's month, not the grid's first (previous-month) cell", () => {
    const anchor = "2026-12-15";
    expect(windowOf("month", anchor).from.slice(0, 7)).toBe("2026-11");
    expect(openMonth(params(`date=${anchor}`), "2026-12-02")).toBe("2026-12");
  });
  it("week spanning two months: the selected day's month", () => {
    expect(windowOf("week", "2026-11-30")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(monthOfAnchor("2026-11-30")).toBe("2026-11");
    expect(monthOfAnchor("2026-12-03")).toBe("2026-12");
  });
});
