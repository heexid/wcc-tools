import { describe, expect, it } from "vitest";
import { attentionLabel, upcomingLabel } from "@/lib/booking/rail-state";

// F20 — collapsed rail tooltip / accessible-name copy (Figma "Booking rail tooltip": "4 upcoming bookings", "2 need attention").
describe("rail counts copy", () => {
  it("upcoming: plural, singular, none", () => {
    expect(upcomingLabel(4)).toBe("4 upcoming bookings");
    expect(upcomingLabel(1)).toBe("1 upcoming booking");
    expect(upcomingLabel(0)).toBe("No upcoming bookings");
  });
  it("needs attention: plural, singular, none", () => {
    expect(attentionLabel(2)).toBe("2 need attention");
    expect(attentionLabel(1)).toBe("1 needs attention");
    expect(attentionLabel(0)).toBe("Nothing needs attention");
  });
  it("counts are not capped at the rail's 4 items", () => {
    expect(upcomingLabel(9)).toBe("9 upcoming bookings");
  });
});
