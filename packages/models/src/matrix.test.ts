import { describe, expect, it } from "vitest";

import { MATRIX_CONFIG, MatrixQuerySchema, quadrantOf } from "./matrix.js";

describe("REQ-DASH-010: priority matrix quadrants", () => {
  it("REQ-DASH-010 AC2: the defaults are 60 and 60 with the four documented names", () => {
    expect(MATRIX_CONFIG.MarketPotential).toBe(60);
    expect(MATRIX_CONFIG.TechnicalFeasibility).toBe(60);
    expect(MATRIX_CONFIG.Names).toEqual({
      "pursue-now": "Pursue now",
      "needs-technology": "Needs technology",
      "quick-win": "Quick win",
      monitor: "Monitor",
    });
  });

  it("REQ-DASH-010 AC2: a value equal to a threshold counts as high", () => {
    expect(quadrantOf(60, 60)).toBe("pursue-now");
    expect(quadrantOf(60, 59.99)).toBe("needs-technology");
    expect(quadrantOf(59.99, 60)).toBe("quick-win");
    expect(quadrantOf(59.99, 59.99)).toBe("monitor");
  });

  it("REQ-DASH-010 AC2: the corners of the chart fall in the expected quadrants", () => {
    expect(quadrantOf(100, 100)).toBe("pursue-now");
    expect(quadrantOf(100, 0)).toBe("needs-technology");
    expect(quadrantOf(0, 100)).toBe("quick-win");
    expect(quadrantOf(0, 0)).toBe("monitor");
  });

  it("REQ-DASH-010 AC2: other thresholds move the boundaries", () => {
    const config = { ...MATRIX_CONFIG, MarketPotential: 40, TechnicalFeasibility: 80 };
    expect(quadrantOf(40, 80, config)).toBe("pursue-now");
    expect(quadrantOf(50, 79, config)).toBe("needs-technology");
    expect(quadrantOf(39, 80, config)).toBe("quick-win");
  });

  it("REQ-DASH-010 AC4: takes the list filters and refuses a page or a cursor", () => {
    expect(MatrixQuerySchema.safeParse({ band: "High,Exceptional" }).success).toBe(true);
    expect(MatrixQuerySchema.safeParse({ cursor: "x" }).success).toBe(false);
    expect(MatrixQuerySchema.safeParse({ limit: "10" }).success).toBe(false);
  });
});
