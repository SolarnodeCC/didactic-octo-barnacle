import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ingestArxivEntries, ingestOpenAlexWorks, type IngestDeps } from "./ingest-page.js";
import { parseArxivFeed } from "../collectors/arxiv/parse-feed.js";
import { parseOpenAlexPage } from "../collectors/openalex/client.js";
import { type OpenAlexWork } from "../collectors/openalex/types.js";
import { SCOPE_OPENALEX_TOPIC_NAMES } from "../normalize/scope.js";
import { type SqlDatabase } from "../store/sql.js";
import { createHarness, makeWork } from "../test/harness.js";
import { counter, createTestDatabase } from "../test/sqlite-d1.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../fixtures");

function work(name: string): OpenAlexWork {
  return JSON.parse(readFileSync(join(fixtures, "openalex", name), "utf8")) as OpenAlexWork;
}

function setup() {
  const database = createTestDatabase();
  const deps: IngestDeps = {
    Db: database.Db,
    Now: () => "2026-10-29T12:00:00Z",
    NewId: counter(),
  };
  const rows = (table: string) =>
    (database.Raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { deps, rows };
}

describe("REQ-DATA-001: OpenAlex page ingestion", () => {
  it("REQ-DATA-001: a work outside the topic map is skipped and never stored", async () => {
    const { deps, rows } = setup();
    const outside = {
      ...work("work-complete.json"),
      topics: [
        {
          display_name: "Marine biology",
          field: { display_name: "Agricultural and biological sciences" },
          subfield: { display_name: "Aquatic science" },
        },
      ],
    };
    const result = await ingestOpenAlexWorks(
      deps,
      [outside, { ...outside, id: "https://openalex.org/W2", topics: [] }],
      SCOPE_OPENALEX_TOPIC_NAMES,
    );

    expect(result.Counts).toMatchObject({ Fetched: 2, Created: 0, Skipped: 2, Failed: 0 });
    expect(rows("publication")).toBe(0);
  });

  it("REQ-DATA-001: a dataset or a work without an abstract is skipped when the rule asks for it", async () => {
    const { deps, rows } = setup();
    const dataset = {
      ...work("work-complete.json"),
      id: "https://openalex.org/W9",
      type: "dataset",
    };
    const result = await ingestOpenAlexWorks(
      deps,
      [work("work-complete.json"), dataset, work("work-no-abstract.json")],
      SCOPE_OPENALEX_TOPIC_NAMES,
      undefined,
      { WorkTypes: ["article", "preprint"], RequireAbstract: true },
    );

    expect(result.Counts).toMatchObject({ Fetched: 3, Created: 1, Skipped: 2, Failed: 0 });
    expect(rows("publication")).toBe(1);
  });

  it("REQ-DATA-009: a work dated after the day of the run is skipped, one dated that day is stored", async () => {
    const { deps, rows } = setup();
    const today = { ...work("work-complete.json"), publication_date: "2026-10-30" };
    const future = {
      ...work("work-complete.json"),
      id: "https://openalex.org/W8",
      publication_date: "2027-11-03",
    };
    const result = await ingestOpenAlexWorks(
      deps,
      [today, future],
      SCOPE_OPENALEX_TOPIC_NAMES,
      undefined,
      { LatestDate: "2026-10-30" },
    );

    expect(result.Counts).toMatchObject({ Fetched: 2, Created: 1, Skipped: 1, Failed: 0 });
    expect(rows("publication")).toBe(1);
  });

  it("REQ-DATA-001: only the primary topic decides the scope, not a secondary topic", async () => {
    const { deps, rows } = setup();
    const inScope = work("work-complete.json").topics?.[0];
    const outside = {
      display_name: "Marine biology",
      field: { display_name: "Agricultural and biological sciences" },
      subfield: { display_name: "Aquatic science" },
    };
    const secondaryOnly = {
      ...work("work-complete.json"),
      primary_topic: outside,
      topics: [outside, ...(inScope ? [inScope] : [])],
    };
    const primary = {
      ...work("work-no-abstract.json"),
      primary_topic: inScope ?? null,
    };
    const result = await ingestOpenAlexWorks(
      deps,
      [secondaryOnly, primary],
      SCOPE_OPENALEX_TOPIC_NAMES,
    );

    expect(inScope).toBeDefined();
    expect(result.Counts).toMatchObject({ Fetched: 2, Created: 1, Skipped: 1, Failed: 0 });
    expect(rows("publication")).toBe(1);
  });

  it("REQ-DATA-001: one failing item is recorded and does not stop the page", async () => {
    const { deps, rows } = setup();
    const broken = {
      title: "No id",
      topics: work("work-complete.json").topics,
    } as unknown as OpenAlexWork;
    const result = await ingestOpenAlexWorks(
      deps,
      [work("work-complete.json"), broken, work("work-no-abstract.json")],
      SCOPE_OPENALEX_TOPIC_NAMES,
    );

    expect(result.Counts).toEqual({
      Fetched: 3,
      Created: 2,
      Updated: 0,
      Skipped: 0,
      Failed: 1,
      DeadLettered: 0,
    });
    expect(result.Failures).toHaveLength(1);
    expect(rows("publication")).toBe(2);
  });

  it("REQ-NFR-021: a work the schema rejected is counted and recorded as a failed item", async () => {
    const { deps, rows } = setup();
    const page = parseOpenAlexPage(
      JSON.stringify({
        results: [work("work-complete.json"), { id: "https://openalex.org/W9", topics: "x" }],
        meta: { next_cursor: null },
      }),
    );
    const result = await ingestOpenAlexWorks(
      deps,
      page.Works,
      SCOPE_OPENALEX_TOPIC_NAMES,
      undefined,
      {},
      page.Rejected,
    );

    expect(result.Counts).toMatchObject({ Fetched: 2, Created: 1, Failed: 1 });
    expect(result.Failures).toEqual([
      {
        SourceId: "https://openalex.org/W9",
        Reason: "OpenAlex work does not match the schema (topics: invalid_type)",
      },
    ]);
    expect(rows("publication")).toBe(1);
  });

  it("REQ-DATA-001: a repeated run creates no duplicates and counts the items as skipped", async () => {
    const { deps, rows } = setup();
    const works = [work("work-complete.json"), work("work-no-abstract.json")];
    await ingestOpenAlexWorks(deps, works, SCOPE_OPENALEX_TOPIC_NAMES);
    const again = await ingestOpenAlexWorks(deps, works, SCOPE_OPENALEX_TOPIC_NAMES);

    expect(again.Counts).toMatchObject({ Created: 0, Updated: 0, Skipped: 2, Failed: 0 });
    expect(rows("publication")).toBe(2);
    expect(rows("source_record")).toBe(2);
  });
});

describe("REQ-DATA-002: arXiv page ingestion", () => {
  const feed = readFileSync(join(fixtures, "arxiv", "feed.xml"), "utf8");

  it("REQ-DATA-002: skips out-of-scope preprints and stores the rest", async () => {
    const { deps, rows } = setup();
    const result = await ingestArxivEntries(deps, parseArxivFeed(feed));

    expect(result.Counts).toMatchObject({ Fetched: 3, Created: 2, Skipped: 1, Failed: 0 });
    expect(rows("publication")).toBe(2);
  });

  it("REQ-DATA-009: a preprint first published before the limit is skipped, also with a recent update", async () => {
    const { deps, rows } = setup();
    const entries = parseArxivFeed(feed).map((entry) => ({
      ...entry,
      published: "2025-01-01T00:00:00Z",
      updated: "2026-10-28T00:00:00Z",
    }));
    const result = await ingestArxivEntries(deps, entries, undefined, "2026-08-01");

    expect(result.Counts).toMatchObject({ Fetched: 3, Created: 0, Skipped: 3 });
    expect(rows("publication")).toBe(0);
  });

  it("REQ-DATA-002: a repeated run does not create duplicate preprints", async () => {
    const { deps, rows } = setup();
    const entries = parseArxivFeed(feed);
    await ingestArxivEntries(deps, entries);
    const again = await ingestArxivEntries(deps, entries);

    expect(again.Counts).toMatchObject({ Created: 0, Updated: 0, Skipped: 3 });
    expect(rows("publication")).toBe(2);
    expect(rows("source_record")).toBe(2);
  });
});

describe("REQ-DATA-009: a store failure is tried twice before the item counts as failed", () => {
  it("REQ-DATA-009: a work whose first store fails is stored at the end of the page", async () => {
    const h = createHarness();
    let failures = 0;
    const db: SqlDatabase = {
      prepare: (sql) => h.Deps.Db.prepare(sql),
      batch: (statements) => {
        if (failures === 0) {
          failures += 1;
          return Promise.reject(new Error("D1 DB is overloaded"));
        }
        return h.Deps.Db.batch(statements);
      },
    };
    const result = await ingestOpenAlexWorks(
      { Db: db, Now: h.Deps.Now, NewId: h.Deps.NewId },
      [makeWork(1), makeWork(2)],
      SCOPE_OPENALEX_TOPIC_NAMES,
    );
    expect(failures).toBe(1);
    expect(result.Counts).toMatchObject({ Fetched: 2, Created: 2, Failed: 0 });
    expect(result.Failures).toEqual([]);
  });
});
