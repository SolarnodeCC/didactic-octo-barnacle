import { describe, expect, it } from "vitest";

import { checkTamArithmetic } from "./market-arithmetic.js";
import { tamArithmeticHolds } from "./market.js";

const tam = (high: number, currency = "EUR") => ({
  Low: { Amount: high / 2, Currency: currency },
  High: { Amount: high, Currency: currency },
  Year: 2026,
  Geography: "EU",
  Basis: "estimated" as const,
  Source: null,
});

const check = (high: number, ...assumptions: string[]) =>
  checkTamArithmetic({ TAM: tam(high), Assumptions: assumptions });

describe("REQ-AGENT-003: the TAM follows from the stated assumptions (ADR 0213)", () => {
  it("REQ-AGENT-003: AC3 the wrong figures of 2026-12-30 in staging are too high", () => {
    expect(
      check(
        1.86e9,
        "TAM = global ESG audit & assurance software, USD 1.14bn in 2026, converted at 1.1 USD/EUR.",
      ),
    ).toBe("too-high");
    expect(
      check(
        374e6,
        "TAM = global AI data center operations management software (USD 213.7M in 2026, [4]) converted at 1.1 USD/EUR and narrowed to EU at 25-33%.",
        "SAM = EU share of AI HPC operators, ~5-15% of TAM.",
      ),
    ).toBe("too-high");
  });

  it("REQ-AGENT-003: AC3 a figure narrowed as stated is consistent, also over two assumptions", () => {
    expect(
      check(
        840e6,
        "TAM uses global Database Optimization Tool market USD 2.78B in 2025 [6], converted at 1.1 USD/EUR.",
        "EU share set at 25-33% of global software market, yielding EUR 630-840M.",
      ),
    ).toBe("consistent");
  });

  it("REQ-AGENT-003: AC3 a figure that is already regional needs no share", () => {
    expect(
      check(
        500e6,
        "TAM is Europe AML software spend; USD 489.08m in 2025 converted at 1.1 USD/EUR.",
        "SAM narrows TAM to European PSPs, estimated at 3-9% of TAM.",
      ),
    ).toBe("consistent");
  });

  it("REQ-AGENT-003: AC3 a growth rate is not read as a share", () => {
    expect(
      check(
        560e6,
        "Global patch software USD 1.79bn (2025) grown at 10% to 2026, narrowed to EU at 25-30%.",
      ),
    ).toBe("consistent");
  });

  it("REQ-AGENT-003: AC3 no figure, no share, or another currency is unreadable", () => {
    expect(check(1e9, "A quarter of the global market.")).toBe("unreadable");
    expect(check(1e9, "Global market of USD 4bn, narrowed to the EU.")).toBe("unreadable");
    expect(
      checkTamArithmetic({ TAM: tam(1e9, "USD"), Assumptions: ["Global market of USD 1bn."] }),
    ).toBe("unreadable");
  });
});

describe("REQ-TEST-004: a run fails on its TAM arithmetic (ADR 0213)", () => {
  const threshold = {
    metric: "entry-pass-rate",
    minimum: 0.75,
    tolerance: 0.05,
    tamArithmetic: { maxTooHigh: 0.15, minReadable: 0.6 },
  } as const;

  it("REQ-TEST-004: AC2 the runs of 2026-12-29 pass with reasoning and fail without it", () => {
    const holds = (Consistent: number, TooHigh: number, Unreadable: number) =>
      tamArithmeticHolds({ Consistent, TooHigh, Unreadable }, threshold);
    expect(holds(26, 1, 4)).toBe(true);
    expect(holds(25, 0, 6)).toBe(true);
    expect(holds(21, 10, 0)).toBe(false);
    expect(holds(19, 12, 0)).toBe(false);
  });

  it("REQ-TEST-004: AC2 a run whose answers can no longer be read fails, and no limits means no check", () => {
    const counts = { Consistent: 10, TooHigh: 0, Unreadable: 21 };
    expect(tamArithmeticHolds(counts, threshold)).toBe(false);
    expect(
      tamArithmeticHolds(counts, { metric: "entry-pass-rate", minimum: 0.75, tolerance: 0.05 }),
    ).toBe(true);
  });
});
