import { describe, expect, it } from "vitest";

import { createTestDatabase } from "../test/sqlite-d1.js";
import { seedOpportunity } from "../test/opportunity-seed.js";
import { createE2eSearchPort } from "./e2e-search.js";

describe("REQ-DASH-015: end-to-end search without Vectorize", () => {
  it("REQ-DASH-015 AC1: ranks a publication whose title holds the query words first", async () => {
    const { Raw: raw, Db: db } = createTestDatabase();
    seedOpportunity(raw, { Id: "o_focus", StartupName: "Focus" });
    seedOpportunity(raw, { Id: "o_battery", StartupName: "Battery" });
    raw
      .prepare("UPDATE publication SET title = ? WHERE id = ?")
      .run("Focus time planner for research teams", "pub_o_focus");
    raw
      .prepare("UPDATE publication SET title = ? WHERE id = ?")
      .run("Battery recycling of lithium cells", "pub_o_battery");

    const result = await createE2eSearchPort(db)("focus time");
    expect(result).toEqual({
      Ok: true,
      Hits: [{ PublicationId: "pub_o_focus", Score: 1 }],
    });
  });

  it("REQ-DASH-015 AC3: a query with no matching publication returns no hits", async () => {
    const { Raw: raw, Db: db } = createTestDatabase();
    seedOpportunity(raw, { Id: "o_focus" });
    expect(await createE2eSearchPort(db)("zzzznotfound")).toEqual({ Ok: true, Hits: [] });
  });
});
