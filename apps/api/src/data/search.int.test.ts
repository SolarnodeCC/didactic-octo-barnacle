import { fakeEmbedding, type OpportunitySearchResponse } from "@roi/models";
import { describe, expect, it } from "vitest";

import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

type ErrorBody = { Error: { Code: string } };
const code = (body: unknown) => (body as ErrorBody).Error.Code;
const results = (body: unknown) => body as OpportunitySearchResponse;

/** What each publication is about; its vector is the fake embedding of this text. */
const TOPICS: Record<string, string> = {
  o_a: "battery storage for the electricity grid",
  o_b: "battery recycling of lithium cells",
  o_c: "protein folding for drug discovery",
  o_d: "grid frequency control with storage",
  o_hidden: "battery storage hidden",
};

async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  const viewer = await b.addUser(admin, "vi@example.com", "viewer");
  seedOpportunity(b.raw, { Id: "o_a", Score: 80, Industries: ["energy-utilities"] });
  seedOpportunity(b.raw, { Id: "o_b", Score: 60, Industries: ["automotive"] });
  seedOpportunity(b.raw, { Id: "o_c", Score: 95, Industries: ["life-sciences"] });
  seedOpportunity(b.raw, { Id: "o_d", Score: 50, Industries: ["energy-utilities"] });
  seedOpportunity(b.raw, { Id: "o_hidden", Score: 99, Status: "hidden" });
  b.raw
    .prepare(
      `INSERT INTO embedding_index (id, binding, vectorize_name, model_name, model_version, dimensions, metric, current)
       VALUES ('emb_1', 'PUBLICATION_VECTORS', 'roi-publications-local', '@cf/baai/bge-base-en-v1.5', 'v1.5', 768, 'cosine', 1)`,
    )
    .run();
  await b.vectors.upsert(
    Object.entries(TOPICS).map(([id, text]) => ({
      id: `pub_${id}`,
      values: fakeEmbedding(text),
      metadata: { source: "openalex", published_day: 20260915, has_opportunity: 1 },
    })),
  );
  return { b, admin, viewer };
}

const search = (q: string, extra = "") =>
  `/api/v1/opportunities/search?q=${encodeURIComponent(q)}${extra}`;

describe("REQ-API-006: search by meaning", () => {
  it("REQ-API-006: returns listed opportunities best match first, with their similarity", async () => {
    const { viewer } = await setup();
    const found = results((await viewer.send("GET", search("battery storage grid"))).Body);
    const ids = found.Items.map((entry) => entry.Id);
    expect(ids[0]).toBe("o_a");
    expect(ids).not.toContain("o_hidden");
    expect(ids).toContain("o_c");
    const similarities = found.Items.map((entry) => entry.Similarity);
    expect([...similarities].sort((x, y) => y - x)).toEqual(similarities);
    expect(found.Items[0]).toMatchObject({ Score: 80, Band: "High", DecisionStatus: "undecided" });
  });

  it("REQ-API-006: an opportunity is found although 150 other publications are closer", async () => {
    const { b, viewer } = await setup();
    await b.vectors.upsert(
      Array.from({ length: 150 }, (_, i) => ({
        id: `pub_other_${i}`,
        values: fakeEmbedding("battery storage grid"),
        metadata: { source: "openalex", published_day: 20260915 },
      })),
    );
    const found = results((await viewer.send("GET", search("battery storage grid"))).Body);
    expect(found.Items[0]?.Id).toBe("o_a");
    expect(found.Items).toHaveLength(4);
  });

  it("REQ-API-006: the list filters and the cursor apply to the results", async () => {
    const { viewer } = await setup();
    const energy = results(
      (await viewer.send("GET", search("battery storage grid", "&industry=energy-utilities"))).Body,
    );
    expect(energy.Items.map((entry) => entry.Id)).toEqual(["o_a", "o_d"]);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const extra: string = cursor === null ? "&limit=1" : `&limit=1&cursor=${cursor}`;
      const page = results((await viewer.send("GET", search("battery storage grid", extra))).Body);
      seen.push(...page.Items.map((entry) => entry.Id));
      cursor = page.NextCursor;
    } while (cursor !== null);
    expect(seen).toHaveLength(4);
    expect(seen[0]).toBe("o_a");
  });

  it("REQ-API-006: an empty, too short, or too long query is a validation error", async () => {
    const { viewer } = await setup();
    for (const query of ["", "ab", "x".repeat(301)]) {
      expect(code((await viewer.send("GET", search(query))).Body)).toBe("validation_error");
    }
    expect(code((await viewer.send("GET", "/api/v1/opportunities/search")).Body)).toBe(
      "validation_error",
    );
    expect(code((await viewer.send("GET", search("battery", "&cursor=bad"))).Body)).toBe(
      "validation_error",
    );
  });

  it("REQ-API-006: the query is embedded through AI Gateway with the current index's model, recorded under the day's budget, and never stored", async () => {
    const { b, viewer } = await setup();
    b.raw
      .prepare(
        "INSERT INTO budget_day (day, limit_amount, spent_amount, currency) VALUES ('2026-12-14', 1, 0, 'EUR')",
      )
      .run();
    await viewer.send("GET", search("a secret query about batteries"));
    const calls = b.raw
      .prepare(
        "SELECT run_kind, run_id, step_name, model, call_kind, search_query, outcome, cost_amount FROM model_call",
      )
      .all();
    expect(calls).toEqual([
      {
        run_kind: "processing",
        run_id: "api-search-2026-12-14",
        step_name: "search",
        model: "@cf/baai/bge-base-en-v1.5",
        call_kind: "model",
        search_query: null,
        outcome: "ok",
        cost_amount: expect.any(Number) as number,
      },
    ]);
    const spent = b.raw.prepare("SELECT spent_amount FROM budget_day").get() as {
      spent_amount: number;
    };
    expect(spent.spent_amount).toBeGreaterThan(0);
    const everything = JSON.stringify(
      b.raw
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((table) => b.raw.prepare(`SELECT * FROM "${(table as { name: string }).name}"`).all()),
    );
    expect(everything).not.toMatch(/secret query/u);
    expect(b.logs.join("\n")).not.toMatch(/secret query/u);
  });

  it("REQ-API-006: search stops while the day's budget is stopped, and when the model fails", async () => {
    const { b, viewer } = await setup();
    b.raw
      .prepare(
        "INSERT INTO budget_day (day, limit_amount, spent_amount, currency, stopped_at) VALUES ('2026-12-14', 1, 1, 'EUR', '2026-12-14T09:00:00.000Z')",
      )
      .run();
    const stopped = await viewer.send("GET", search("battery storage"));
    expect(stopped.Status).toBe(503);
    expect(code(stopped.Body)).toBe("unavailable");

    b.raw.prepare("DELETE FROM budget_day").run();
    b.scriptSearch([
      { Kind: "error", Status: 500 },
      { Kind: "error", Status: 500 },
    ]);
    expect((await viewer.send("GET", search("battery storage"))).Status).toBe(503);
    expect(b.logs.join("\n")).toMatch(/api\.search_unavailable.*provider-error/u);
  });

  it("REQ-API-006: without the AI binding search answers unavailable", async () => {
    const { b, viewer } = await setup();
    b.unbindSearch();
    expect(code((await viewer.send("GET", search("battery storage"))).Body)).toBe("unavailable");
  });

  it("REQ-ACC-005: searches are limited per user per hour", async () => {
    const { b, viewer } = await setup();
    for (let index = 0; index < 60; index += 1) {
      expect((await viewer.send("GET", search("battery storage"))).Status).toBe(200);
    }
    expect(code((await viewer.send("GET", search("battery storage"))).Body)).toBe("rate_limited");
    b.advance(60 * 60 * 1000);
    expect((await viewer.send("GET", search("battery storage"))).Status).toBe(200);
  });
});
