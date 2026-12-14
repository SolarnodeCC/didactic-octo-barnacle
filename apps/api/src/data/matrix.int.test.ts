import { MatrixResponseSchema } from "@roi/models";
import { describe, expect, it } from "vitest";

import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  const viewer = await b.addUser(admin, "vi@example.com", "viewer");
  const place = (
    Id: string,
    Score: number,
    MarketPotential: number,
    TechnicalFeasibility: number,
  ) =>
    seedOpportunity(b.raw, {
      Id,
      Score,
      Industries: [Id === "o_bank" ? "banking" : "insurance"],
      Categories: { MarketPotential, TechnicalFeasibility },
    });
  place("o_bank", 92, 60, 60);
  place("o_tech", 75, 80, 59);
  place("o_quick", 50, 10, 90);
  place("o_low", 20, 59, 0);
  seedOpportunity(b.raw, { Id: "o_hidden", Score: 99, Status: "hidden" });
  seedOpportunity(b.raw, { Id: "o_incomplete", Status: "incomplete" });
  return { b, viewer };
}

describe("REQ-DASH-010: GET /api/v1/matrix", () => {
  it("REQ-DASH-010 AC1, AC2, AC6: places every complete opportunity in its quadrant with the thresholds in use", async () => {
    const { viewer } = await setup();
    const response = await viewer.send("GET", "/api/v1/matrix");
    expect(response.Status).toBe(200);
    const body = MatrixResponseSchema.parse(response.Body);
    expect(body.Config.MarketPotential).toBe(60);
    expect(body.Config.TechnicalFeasibility).toBe(60);
    expect(body.Points.map((point) => [point.Id, point.Quadrant])).toEqual([
      ["o_bank", "pursue-now"],
      ["o_tech", "needs-technology"],
      ["o_quick", "quick-win"],
      ["o_low", "monitor"],
    ]);
    expect(body.Points[1]).toMatchObject({ MarketPotential: 80, TechnicalFeasibility: 59 });
    expect(body.Quadrants).toEqual([
      { Quadrant: "pursue-now", Count: 1 },
      { Quadrant: "needs-technology", Count: 1 },
      { Quadrant: "quick-win", Count: 1 },
      { Quadrant: "monitor", Count: 1 },
    ]);
    expect(body.Truncated).toBe(false);
  });

  it("REQ-DASH-010 AC4: the list filters apply, and the counts follow them", async () => {
    const { viewer } = await setup();
    const body = MatrixResponseSchema.parse(
      (await viewer.send("GET", "/api/v1/matrix?industry=insurance&band=High,Low")).Body,
    );
    expect(body.Points.map((point) => point.Id)).toEqual(["o_tech", "o_low"]);
    expect(body.Quadrants.find((entry) => entry.Quadrant === "pursue-now")?.Count).toBe(0);
  });

  it("REQ-DASH-010 AC4: a page, a cursor, or an unknown filter is refused, and only GET is allowed", async () => {
    const { viewer } = await setup();
    expect((await viewer.send("GET", "/api/v1/matrix?limit=5")).Status).toBe(400);
    expect((await viewer.send("GET", "/api/v1/matrix?band=Huge")).Status).toBe(400);
    expect((await viewer.send("POST", "/api/v1/matrix", {})).Status).toBe(405);
  });

  it("REQ-NFR-007: the matrix needs a session", async () => {
    const { b } = await setup();
    expect((await b.client().send("GET", "/api/v1/matrix")).Status).toBe(401);
  });
});
