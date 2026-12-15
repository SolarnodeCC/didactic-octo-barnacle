import { TRENDS_TOP_TOPICS, TrendsResponseSchema } from "@roi/models";
import { describe, expect, it } from "vitest";

import { TOPIC_QUERIES, trendsRange } from "./trends.js";
import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

const STAMP = "2026-12-01T10:00:00.000Z";

async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  const viewer = await b.addUser(admin, "vi@example.com", "viewer");
  const addPublication = (id: string, publishedAt: string, topic: string | null, retracted = 0) =>
    b.raw
      .prepare(
        `INSERT INTO publication (id, title, published_at, abstract, completeness, retracted,
           primary_topic, primary_topic_checked, created_at, updated_at)
         VALUES (?, ?, ?, 'An abstract.', 'complete', ?, ?, 1, ?, ?)`,
      )
      .run(id, `Title ${id}`, publishedAt, retracted, topic, STAMP, STAMP);
  return { b, viewer, addPublication };
}

describe("REQ-DASH-003: GET /api/v1/trends", () => {
  it("REQ-DASH-003 AC1: counts complete opportunities per industry per month of publication", async () => {
    const { b, viewer } = await setup();
    seedOpportunity(b.raw, { Id: "o_a", PublishedAt: "2026-10-03", Industries: ["banking"] });
    seedOpportunity(b.raw, {
      Id: "o_b",
      PublishedAt: "2026-10-20",
      Industries: ["banking", "insurance"],
    });
    seedOpportunity(b.raw, { Id: "o_c", PublishedAt: "2026-12-01", Industries: ["insurance"] });
    seedOpportunity(b.raw, { Id: "o_hidden", PublishedAt: "2026-10-05", Status: "hidden" });
    seedOpportunity(b.raw, { Id: "o_old", PublishedAt: "2025-01-05", Industries: ["banking"] });

    const response = await viewer.send("GET", "/api/v1/trends?from=2026-10&to=2026-12");
    expect(response.Status).toBe(200);
    const body = TrendsResponseSchema.parse(response.Body);
    expect(body.Months).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(body.Industries).toEqual([
      { Industry: "banking", Counts: [2, 0, 0] },
      { Industry: "insurance", Counts: [1, 0, 1] },
    ]);
  });

  it("REQ-DASH-003 AC2: shows the 20 most active topics, groups the rest as Other, and counts publications without a topic", async () => {
    const { viewer, addPublication } = await setup();
    // Topic t00 is the most active; t00..t19 have 21..2 publications, t20 and t21 one each.
    for (let topic = 0; topic < TRENDS_TOP_TOPICS + 2; topic += 1) {
      const count = Math.max(TRENDS_TOP_TOPICS + 1 - topic, 1);
      for (let index = 0; index < count; index += 1) {
        const month = index % 2 === 0 ? "2026-11-10" : "2026-12-10";
        addPublication(`p_${topic}_${index}`, month, `t${String(topic).padStart(2, "0")}`);
      }
    }
    addPublication("p_arxiv_1", "2026-11-11", null);
    addPublication("p_arxiv_2", "2026-12-11", null);
    addPublication("p_retracted", "2026-11-12", "t21", 1);
    addPublication("p_outside", "2026-09-30", "t21");

    const body = TrendsResponseSchema.parse(
      (await viewer.send("GET", "/api/v1/trends?from=2026-11&to=2026-12")).Body,
    );
    expect(body.Topics).toHaveLength(TRENDS_TOP_TOPICS + 1);
    expect(body.Topics[0]).toEqual({ Topic: "t00", Other: false, Counts: [11, 10] });
    expect(body.Topics[TRENDS_TOP_TOPICS - 1]?.Topic).toBe("t19");
    expect(body.Topics.at(-1)).toEqual({ Topic: "Other", Other: true, Counts: [2, 0] });
    expect(body.WithoutTopic).toBe(2);
  });

  it("REQ-DASH-003 AC3: defaults to the last 12 months and refuses a range over 24 months", async () => {
    const { viewer } = await setup();
    const body = TrendsResponseSchema.parse((await viewer.send("GET", "/api/v1/trends")).Body);
    expect([body.From, body.To, body.Months.length]).toEqual(["2026-01", "2026-12", 12]);
    expect(body.Topics).toEqual([]);
    expect(body.WithoutTopic).toBe(0);

    const tooLong = await viewer.send("GET", "/api/v1/trends?from=2024-12&to=2026-12");
    expect(tooLong.Status).toBe(400);
    const reversed = await viewer.send("GET", "/api/v1/trends?from=2026-12&to=2026-11");
    expect(reversed.Status).toBe(400);
    const unknown = await viewer.send("GET", "/api/v1/trends?industry=banking");
    expect(unknown.Status).toBe(400);
  });

  it("REQ-DASH-003 AC3: a range with one end runs 12 months from or to it", () => {
    const now = new Date("2026-12-14T10:00:00Z");
    expect(trendsRange({ from: "2025-11" }, now)).toEqual({ From: "2025-11", To: "2026-10" });
    expect(trendsRange({ to: "2026-03" }, now)).toEqual({ From: "2025-04", To: "2026-03" });
  });

  it("REQ-DASH-003 AC2: every topic query reads the covering publication index only", () => {
    const { raw } = bench();
    for (const sql of TOPIC_QUERIES) {
      const binds = sql.includes("json_each")
        ? ["2026-01-01", "2027-01-01", "[]"]
        : ["2026-01-01", "2027-01-01"];
      if (sql.includes("LIMIT ?")) binds.push("20");
      const plan = raw
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...binds)
        .map((step) => String(Object.values(step).at(-1)));
      expect(plan.join(" | ")).toContain("USING COVERING INDEX publication_published_topic_idx");
      expect(plan.join(" | ")).not.toMatch(/SCAN publication\b(?! USING)/u);
    }
  });
});
