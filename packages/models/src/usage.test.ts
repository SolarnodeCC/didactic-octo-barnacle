import { describe, expect, it } from "vitest";

import { UsageQuerySchema, daySpan, daysBetween, shiftDay } from "./usage.js";

describe("REQ-DASH-008: usage date range", () => {
  it("REQ-DASH-008 AC1: counts and lists the days of a range across a month end", () => {
    expect(shiftDay("2026-12-30", 3)).toBe("2027-01-02");
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
    expect(daySpan("2026-12-01", "2026-12-31")).toBe(31);
    expect(daysBetween("2026-12-30", "2027-01-01")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
    ]);
  });

  it("REQ-DASH-008 AC1: accepts one day up to 92 days and refuses a reversed or longer range", () => {
    expect(UsageQuerySchema.safeParse({ from: "2026-12-01", to: "2026-12-01" }).success).toBe(true);
    expect(UsageQuerySchema.safeParse({ from: "2026-09-15", to: "2026-12-15" }).success).toBe(true);
    expect(UsageQuerySchema.safeParse({ from: "2026-09-14", to: "2026-12-15" }).success).toBe(
      false,
    );
    expect(UsageQuerySchema.safeParse({ from: "2026-12-02", to: "2026-12-01" }).success).toBe(
      false,
    );
    expect(UsageQuerySchema.safeParse({ from: "2026-12-01", extra: "1" }).success).toBe(false);
  });
});
