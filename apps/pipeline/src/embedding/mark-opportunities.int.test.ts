import { FakeWorkersAi } from "@roi/models";
import { FakeVectorize } from "@roi/vector-store";
import { describe, expect, it } from "vitest";

import { markOpportunityVectors, UNMARKED_SQL } from "./mark-opportunities.js";
import { registryIndexes } from "../store/embedding-index-repo.js";
import { createHarness, type Harness } from "../test/harness.js";

const VALUES = [0.1, 0.2, 0.3];

async function setup(ids: readonly string[]) {
  const index = new FakeVectorize();
  const h = createHarness(
    {},
    { Embedding: { Ai: new FakeWorkersAi([]), Indexes: { PUBLICATION_VECTORS: index } } },
  );
  const [entry] = await registryIndexes(h.Deps.Db, "test");
  for (const id of ids) {
    h.Database.Raw.prepare(
      `INSERT INTO publication (id, title, completeness, topics_json, published_at, created_at, updated_at)
       VALUES (?, 'T', 'complete', '[]', '2026-10-20', '2026-10-21', '2026-10-21')`,
    ).run(id);
    h.Database.Raw.prepare(
      `INSERT INTO embedding (id, publication_id, embedding_index_id, vectorize_id, model_name, model_version, input_kind, created_at)
       VALUES (?, ?, ?, ?, 'm', 'v', 'title-abstract', '2026-10-21')`,
    ).run(`emb_${id}`, id, entry?.Id, id);
    await index.upsert([
      { id, values: VALUES, metadata: { source: "arxiv", published_day: 20261020 } },
    ]);
  }
  return { h, index };
}

function addOpportunity(h: Harness, publicationId: string): void {
  const raw = h.Database.Raw;
  raw.pragma("foreign_keys = OFF");
  const insert = (table: string, given: Record<string, unknown>) => {
    // Only the columns this test is about matter; the other required ones get a filler.
    const columns = raw.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string;
      notnull: number;
      dflt_value: string | null;
      type: string;
    }>;
    const row: Record<string, unknown> = { ...given };
    for (const column of columns) {
      if (column.notnull === 1 && column.dflt_value === null && !(column.name in row)) {
        row[column.name] = column.type === "TEXT" ? "x" : 0;
      }
    }
    const names = Object.keys(row);
    raw
      .prepare(
        `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
      )
      .run(...Object.values(row));
  };
  insert("candidate", { id: `cand_${publicationId}`, publication_id: publicationId });
  insert("opportunity", {
    id: `opp_${publicationId}`,
    candidate_id: `cand_${publicationId}`,
    pipeline_status: "complete",
  });
}

describe("REQ-API-006: vectors of publications with an opportunity are marked", () => {
  it("REQ-API-006: only a publication with an opportunity is marked, once, with its vector unchanged", async () => {
    const { h, index } = await setup(["pub_with", "pub_without"]);
    addOpportunity(h, "pub_with");

    expect(await markOpportunityVectors(h.Deps)).toBe(1);
    expect(index.Vectors.get("pub_with")).toMatchObject({
      values: VALUES,
      metadata: { published_day: 20261020, has_opportunity: 1 },
    });
    expect(index.Vectors.get("pub_without")?.metadata.has_opportunity).toBeUndefined();
    expect(await markOpportunityVectors(h.Deps)).toBe(0);
  });

  it("REQ-API-006: a vector the index does not return yet is marked on a later trigger", async () => {
    const { h, index } = await setup(["pub_late"]);
    addOpportunity(h, "pub_late");
    const record = index.Vectors.get("pub_late");
    index.Vectors.clear();
    expect(await markOpportunityVectors(h.Deps)).toBe(0);

    if (record) await index.upsert([record]);
    expect(await markOpportunityVectors(h.Deps)).toBe(1);
  });

  it("REQ-NFR-010: the query for unmarked vectors scans neither embeddings nor publications", async () => {
    const { h } = await setup([]);
    const plan = h.Database.Raw.prepare(`EXPLAIN QUERY PLAN ${UNMARKED_SQL}`).all("i", 1) as Array<{
      detail: string;
    }>;
    expect(plan.map((row) => row.detail).join("\n")).not.toMatch(/SCAN (e|p|c|sr)\b/u);
  });

  it("REQ-API-006: more vectors than one read returns are all marked", async () => {
    const ids = Array.from({ length: 45 }, (_, i) => `pub_${i}`);
    const { h, index } = await setup(ids);
    ids.forEach((id) => addOpportunity(h, id));
    expect(await markOpportunityVectors(h.Deps)).toBe(45);
    expect([...index.Vectors.values()].every((v) => v.metadata.has_opportunity === 1)).toBe(true);
  });
});
