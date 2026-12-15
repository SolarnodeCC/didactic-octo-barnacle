import { describe, expect, it } from "vitest";

import { TrendsQuerySchema, monthSpan, monthsBetween, shiftMonth } from "./trends.js";

describe("REQ-DASH-003 AC3: the trends range", () => {
  it("REQ-DASH-003 AC3: counts and lists months across a year boundary", () => {
    expect(monthSpan("2025-11", "2026-02")).toBe(4);
    expect(monthsBetween("2025-11", "2026-02")).toEqual([
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
    ]);
    expect(monthsBetween("2026-03", "2026-03")).toEqual(["2026-03"]);
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2025-12", 13)).toBe("2027-01");
  });

  it("REQ-DASH-003 AC3: accepts up to 24 months and refuses more, a reversed range, or a bad month", () => {
    expect(TrendsQuerySchema.safeParse({ from: "2025-01", to: "2026-12" }).success).toBe(true);
    expect(TrendsQuerySchema.safeParse({ from: "2024-12", to: "2026-12" }).success).toBe(false);
    expect(TrendsQuerySchema.safeParse({ from: "2026-05", to: "2026-04" }).success).toBe(false);
    expect(TrendsQuerySchema.safeParse({ from: "2026-13" }).success).toBe(false);
    expect(TrendsQuerySchema.safeParse({}).success).toBe(true);
  });
});
