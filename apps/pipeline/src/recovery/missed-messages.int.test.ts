import { FakeWorkersAi } from "@roi/models";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendMissedEmbeddings, sendMissedTriage } from "./missed-messages.js";
import { runScheduled } from "../schedule/run-scheduled.js";
import { registryIndexes } from "../store/embedding-index-repo.js";
import { createHarness, makeWork, openAlexPage, type Harness } from "../test/harness.js";

const OPENALEX_CRON = "0 6 * * *";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("REQ-TEST-003: unexpected network fetch"))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function processingHarness(): Harness {
  return createHarness(
    {},
    { Triage: { Ai: new FakeWorkersAi([]) }, Embedding: { Ai: new FakeWorkersAi([]) } },
  );
}

/** Distinct message IDs sent so far whose ID starts with the prefix. */
function sent(h: Harness, prefix: string): string[] {
  const ids = h.Queue.sent.map(({ body }) => (body as { MessageId?: string }).MessageId ?? "");
  return [...new Set(ids.filter((id) => id.startsWith(prefix)))].sort();
}

describe("REQ-DATA-011: no stored publication misses its triage and embedding", () => {
  it("REQ-DATA-011: a page that failed after it was stored sends its messages on the retry", async () => {
    const h = processingHarness();
    // An earlier run stored work 9: the retry must not treat it as new.
    h.SetOpenAlexPages([openAlexPage([makeWork(9)], null)]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();
    const before = sent(h, "triage:");
    expect(before).toHaveLength(1);

    h.Clock.Now = "2026-10-31T06:00:00.000Z";
    const works = [makeWork(1), makeWork(2), makeWork(9)];
    h.SetOpenAlexPages([openAlexPage(works, null), openAlexPage(works, null)]);
    const send = h.Queue.sendBatch.bind(h.Queue);
    let failures = 0;
    h.Queue.sendBatch = (messages) => {
      if (failures === 0) {
        failures += 1;
        return Promise.reject(new Error("queue unavailable"));
      }
      return send(messages);
    };
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();

    expect(failures).toBe(1);
    expect(h.Run()["status"]).toBe("succeeded");
    expect(h.Count("publication")).toBe(3);
    expect(sent(h, "triage:")).toHaveLength(3);
    expect(sent(h, "embed:")).toHaveLength(3);
    const resent = h.Queue.sent.filter(
      ({ body }) => (body as { MessageId?: string }).MessageId === before[0],
    );
    expect(resent).toHaveLength(1);
  });

  it("REQ-DATA-011: the daily sweep sends what recent publications never got, once", async () => {
    const h = processingHarness();
    const insert = h.Database.Raw.prepare(
      `INSERT INTO publication (id, title, completeness, topics_json, created_at, updated_at, retracted)
       VALUES (?, 'T', 'complete', '[]', ?, ?, ?)`,
    );
    const add = (id: string, day: string, retracted = 0) =>
      insert.run(id, `${day}T08:00:00.000Z`, `${day}T08:00:00.000Z`, retracted);
    add("pub_missed", "2026-10-28");
    add("pub_consumed", "2026-10-28");
    add("pub_retracted", "2026-10-28", 1);
    add("pub_today", "2026-10-30");
    add("pub_old", "2026-10-15");
    const log = h.Database.Raw.prepare(
      `INSERT INTO queue_message_log (id, message_id, type, schema_version, status, attempts, dead_letter, updated_at, created_at)
       VALUES (?, ?, 't', '1', 'completed', 1, 0, '2026-10-28', '2026-10-28')`,
    );
    const [index] = await registryIndexes(h.Deps.Db, "test");
    log.run("a", "triage:pub_consumed");
    log.run("b", `embed:pub_consumed:${index?.Id}`);

    expect(await sendMissedTriage(h.Deps, "2026-10-30")).toBe(1);
    expect(await sendMissedEmbeddings(h.Deps, "2026-10-30")).toBe(1);
    expect(sent(h, "triage:")).toEqual(["triage:pub_missed"]);
    expect(sent(h, "embed:")).toEqual([`embed:pub_missed:${index?.Id}`]);
  });

  it("REQ-DATA-011: the sweep sends nothing where processing is off", async () => {
    const h = createHarness();
    expect(await sendMissedTriage(h.Deps, "2026-10-30")).toBe(0);
    expect(await sendMissedEmbeddings(h.Deps, "2026-10-30")).toBe(0);
  });

  it("REQ-NFR-010: the sweep reads one day through the creation index", () => {
    const h = createHarness();
    const plan = h.Database.Raw.prepare(
      `EXPLAIN QUERY PLAN SELECT p.id FROM publication p
       WHERE p.created_at >= ? AND p.created_at < ? AND p.retracted = 0
         AND NOT EXISTS (SELECT 1 FROM queue_message_log q WHERE q.message_id = ? || p.id || ?)
         AND NOT EXISTS (SELECT 1 FROM triage_decision t WHERE t.publication_id = p.id)
       ORDER BY p.created_at LIMIT 10`,
    ).all("a", "b", "c", "d") as Array<{ detail: string }>;
    const text = plan.map((row) => row.detail).join("\n");
    expect(text).toContain("publication_created_at_idx");
    expect(text).not.toMatch(/SCAN (p|q|t)\b/u);
  });
});
