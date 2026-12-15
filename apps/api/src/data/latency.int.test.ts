import { OpportunityListResponseSchema } from "@roi/models";
import { describe, expect, it } from "vitest";

import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

/**
 * The latency targets of REQ-NFR-017 AC1 over a seeded database of 10,000 opportunities. The
 * database is SQLite in memory, so the numbers bound the work of the route and its queries, not
 * the network or D1; the staging measurement repeats them against D1 (ADR 0172).
 */

const OPPORTUNITIES = 10_000;
const SAMPLES = 40;
const INDUSTRIES = ["banking", "insurance", "life-sciences", "public-sector", "automotive"];

function percentile95(times: number[]): number {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.ceil(0.95 * sorted.length) - 1] ?? Number.POSITIVE_INFINITY;
}

describe("REQ-NFR-017: list and detail latency on 10,000 opportunities", () => {
  it("REQ-NFR-017 AC1: the list answers within 500 ms and the detail within 800 ms at the 95th percentile", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const viewer = await b.addUser(admin, "v@example.com", "viewer");
    b.raw.transaction(() => {
      for (let index = 0; index < OPPORTUNITIES; index += 1) {
        seedOpportunity(b.raw, {
          Id: `o_${String(index).padStart(5, "0")}`,
          Score: index % 101,
          Industries: [INDUSTRIES[index % INDUSTRIES.length] ?? "other"],
          PublishedAt: `2026-${String((index % 12) + 1).padStart(2, "0")}-15`,
        });
      }
    })();

    async function p95(path: string): Promise<number> {
      const times: number[] = [];
      for (let sample = 0; sample < SAMPLES; sample += 1) {
        const start = performance.now();
        const response = await viewer.send("GET", path);
        times.push(performance.now() - start);
        expect(response.Status, path).toBe(200);
      }
      return percentile95(times);
    }

    const first = OpportunityListResponseSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities")).Body,
    );
    expect(first.NextCursor).not.toBeNull();
    const list = [
      "/api/v1/opportunities",
      "/api/v1/opportunities?industry=banking,insurance&band=High",
      `/api/v1/opportunities?cursor=${encodeURIComponent(first.NextCursor ?? "")}`,
    ];
    for (const path of list) {
      expect(await p95(path), path).toBeLessThan(500);
    }
    expect(await p95("/api/v1/opportunities/o_05000")).toBeLessThan(800);
  }, 120_000);
});
