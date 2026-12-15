import { describe, expect, it } from "vitest";

import { backfillPrimaryTopics, primaryTopicOf } from "./primary-topic.js";
import { mapArxivEntry } from "../collectors/arxiv/map-entry.js";
import { mapOpenAlexWork } from "../collectors/openalex/map-work.js";
import { upsertMappedRecord } from "../store/publication-repo.js";
import { makeEntry, makeWork } from "../test/harness.js";
import { counter, createTestDatabase, type TestDatabase } from "../test/sqlite-d1.js";

const NOW = "2026-12-14T12:00:00Z";

function deps() {
  return { Now: () => NOW, NewId: counter("n") };
}

function topicRow(database: TestDatabase, id: string) {
  return database.Raw.prepare(
    "SELECT primary_topic AS topic, primary_topic_checked AS checked FROM publication WHERE id = ?",
  ).get(id);
}

function onlyPublicationId(database: TestDatabase): string {
  const row: unknown = database.Raw.prepare("SELECT id FROM publication").get();
  if (typeof row !== "object" || row === null || !("id" in row) || typeof row.id !== "string") {
    throw new Error("no publication");
  }
  return row.id;
}

/** A publication as it was stored before migration 0030: no topic, unchecked. */
function legacy(
  database: TestDatabase,
  id: string,
  topics: string[],
  source: "openalex" | "arxiv",
) {
  database.Raw.prepare(
    `INSERT INTO publication (id, title, completeness, topics_json, missing_fields_json, created_at, updated_at)
     VALUES (?, 'A title', 'complete', ?, '[]', ?, ?)`,
  ).run(id, JSON.stringify(topics), NOW, NOW);
  database.Raw.prepare(
    `INSERT INTO source_record (id, publication_id, source, source_work_id, fetched_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(`src_${id}`, id, source, `${source}_${id}`, NOW);
}

describe("REQ-DASH-003: the primary OpenAlex topic of a publication", () => {
  it("REQ-DASH-003 AC2: the first entry that is not an arXiv category, for an OpenAlex publication only", () => {
    expect(primaryTopicOf(["cs.CL", "Health Informatics", "Medicine"], true)).toBe(
      "Health Informatics",
    );
    expect(primaryTopicOf(["hep-th", "physics.optics", "quant-ph"], true)).toBeNull();
    expect(primaryTopicOf(["Health Informatics"], false)).toBeNull();
    expect(primaryTopicOf([], true)).toBeNull();
  });

  it("REQ-DASH-003 AC2: ingestion stores the OpenAlex primary topic and marks the row checked", async () => {
    const database = createTestDatabase();
    await upsertMappedRecord(database.Db, mapOpenAlexWork(makeWork(1), NOW), deps());
    expect(topicRow(database, onlyPublicationId(database))).toEqual({
      topic: "Health Informatics",
      checked: 1,
    });
  });

  it("REQ-DASH-003 AC2: an arXiv-only publication has no topic, and a later arXiv record keeps an OpenAlex topic", async () => {
    const arxivOnly = createTestDatabase();
    await upsertMappedRecord(arxivOnly.Db, mapArxivEntry(makeEntry(1, NOW), NOW), deps());
    expect(topicRow(arxivOnly, onlyPublicationId(arxivOnly))).toEqual({ topic: null, checked: 1 });

    const both = createTestDatabase();
    const work = { ...makeWork(2), doi: "https://doi.org/10.1000/shared" };
    await upsertMappedRecord(both.Db, mapOpenAlexWork(work, NOW), deps());
    const entry = { ...makeEntry(2, NOW), doi: "10.1000/shared" };
    await upsertMappedRecord(both.Db, mapArxivEntry(entry, NOW), deps());
    expect(both.Raw.prepare("SELECT count(*) AS n FROM publication").get()).toEqual({ n: 1 });
    expect(topicRow(both, onlyPublicationId(both))).toEqual({
      topic: "Health Informatics",
      checked: 1,
    });
  });

  it("REQ-DASH-003 AC2: the backfill fills unchecked rows in batches and keeps a topic set meanwhile", async () => {
    const database = createTestDatabase();
    legacy(database, "p_open", ["Battery Materials", "Energy", "Electrochemistry"], "openalex");
    legacy(database, "p_arxiv", ["cs.CL", "cs.IR"], "arxiv");
    legacy(database, "p_set", ["Old Topic"], "openalex");
    legacy(database, "p_bad", ["Grid Storage"], "openalex");
    database.Raw.prepare(
      "UPDATE publication SET primary_topic = 'Set Topic' WHERE id = 'p_set'",
    ).run();
    database.Raw.prepare(
      "UPDATE publication SET topics_json = 'not json' WHERE id = 'p_bad'",
    ).run();

    expect(await backfillPrimaryTopics(database, 3)).toBe(3);
    expect(await backfillPrimaryTopics(database, 3)).toBe(1);
    expect(await backfillPrimaryTopics(database, 3)).toBe(0);
    expect(topicRow(database, "p_open")).toEqual({ topic: "Battery Materials", checked: 1 });
    expect(topicRow(database, "p_arxiv")).toEqual({ topic: null, checked: 1 });
    expect(topicRow(database, "p_set")).toEqual({ topic: "Set Topic", checked: 1 });
    expect(topicRow(database, "p_bad")).toEqual({ topic: null, checked: 1 });
  });
});
