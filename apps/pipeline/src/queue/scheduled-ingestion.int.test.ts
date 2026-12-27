import { SCOPE_OPENALEX_SUBFIELD_IDS } from "../normalize/scope.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { candidateRunEnvelope, fetchPageEnvelope } from "./deps.js";
import { handleFetchPage } from "./fetch-page.js";
import { replayDeadLetter } from "./replay.js";
import { runScheduled } from "../schedule/run-scheduled.js";
import { startRun } from "../schedule/start-run.js";
import {
  arxivPage,
  createHarness,
  makeBrokenWork,
  makeEntry,
  makeWork,
  openAlexPage,
  type Harness,
} from "../test/harness.js";
import { FakeQueue } from "../test/fake-queue.js";

const OPENALEX_CRON = "0 6 * * *";
const ARXIV_CRON = "30 7 * * *";

let h: Harness;

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("REQ-TEST-003: unexpected network fetch"))),
  );
  h = createHarness();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function scriptTwoPages(): void {
  h.SetOpenAlexPages([
    openAlexPage([makeWork(1), makeWork(2)], "cursor-2"),
    openAlexPage([makeWork(3)], null),
  ]);
}

describe("REQ-DATA-001: a scheduled run stores only publication types with an abstract", () => {
  it("REQ-DATA-001: the default config skips a dataset and a work without an abstract", async () => {
    h.SetOpenAlexPages([
      openAlexPage(
        [
          makeWork(1),
          { ...makeWork(2), type: "dataset" },
          { ...makeWork(3), abstract_inverted_index: null },
        ],
        null,
      ),
    ]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();

    expect(h.Count("publication")).toBe(1);
    expect(JSON.parse(h.Run()["counts_json"] as string)).toMatchObject({ Created: 1, Skipped: 2 });
  });
});

describe("REQ-DATA-009: scheduled ingestion through the queue", () => {
  it("REQ-DATA-009: a cron run pages through OpenAlex and stores every work once", async () => {
    scriptTwoPages();
    const started = await runScheduled(h.Deps, OPENALEX_CRON);
    expect(started?.Outcome).toBe("started");
    await h.Drain();

    expect(h.Count("publication")).toBe(3);
    // Every request ends on the day of the run: OpenAlex lists future-dated works (AC7).
    expect(h.OpenAlexRequests).toEqual([
      { FromDate: "2026-10-16", ToDate: "2026-10-30", SubfieldIds: SCOPE_OPENALEX_SUBFIELD_IDS },
      {
        FromDate: "2026-10-16",
        ToDate: "2026-10-30",
        SubfieldIds: SCOPE_OPENALEX_SUBFIELD_IDS,
        Cursor: "cursor-2",
      },
    ]);
    const run = h.Run();
    expect(run["status"]).toBe("succeeded");
    expect(run["pages_done"]).toBe(2);
    expect(JSON.parse(run["counts_json"] as string)).toMatchObject({
      Fetched: 3,
      Created: 3,
      Failed: 0,
    });
  });

  it("REQ-DATA-009: a first run backfills 14 days and stores its start, end, counts, and failures", async () => {
    scriptTwoPages();
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();

    const run = h.Run();
    expect(run["window_from"]).toBe("2026-10-16");
    expect(run["started_at"]).toBe("2026-10-30T06:00:00.000Z");
    expect(run["ended_at"]).not.toBeNull();
    expect(run["cursor"]).toBe("2026-10-30");
    expect(JSON.parse(run["failures_json"] as string)).toEqual([]);
  });

  it("REQ-DATA-009: the next run starts at the last window end minus the overlap", async () => {
    scriptTwoPages();
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();

    h.Clock.Now = "2026-10-31T06:00:00.000Z";
    h.SetOpenAlexPages([openAlexPage([makeWork(3), makeWork(4)], null)]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();

    expect(h.Run()["window_from"]).toBe("2026-10-28");
    expect(h.Count("publication")).toBe(4);
    expect(JSON.parse(h.Run()["counts_json"] as string)).toMatchObject({ Created: 1, Skipped: 1 });
  });

  it("REQ-DATA-009: a run is skipped while the previous one is still running", async () => {
    scriptTwoPages();
    await runScheduled(h.Deps, OPENALEX_CRON);
    h.Clock.Now = "2026-10-30T07:00:00.000Z";
    const second = await startRun(h.Deps, "openalex");
    expect(second.Outcome).toBe("skipped");
    expect(h.Count("ingestion_run")).toBe(1);
  });

  it("REQ-DATA-009: a run that outlives the timeout is closed as failed and a new one starts", async () => {
    scriptTwoPages();
    await runScheduled(h.Deps, OPENALEX_CRON);
    const stuck = h.Run();
    h.Clock.Now = "2026-10-30T13:00:00.000Z";
    const next = await startRun(h.Deps, "openalex");

    expect(next.Outcome).toBe("started");
    expect(h.Run(stuck["id"] as string)["status"]).toBe("failed");
    expect(h.Count("ingestion_run")).toBe(2);
  });

  it("REQ-DATA-009: an unknown cron expression starts nothing", async () => {
    expect(await runScheduled(h.Deps, "5 5 * * *")).toBeNull();
    expect(h.Count("ingestion_run")).toBe(0);
  });
});

describe("REQ-DATA-011: repeated delivery changes nothing", () => {
  function snapshot(harness: Harness) {
    const tables = ["publication", "source_record", "author", "authorship"] as const;
    const counts = Object.fromEntries(tables.map((t) => [t, harness.Count(t)]));
    const run = harness.Run();
    return {
      counts,
      runCounts: run["counts_json"],
      status: run["status"],
      pages: run["pages_done"],
    };
  }

  it("REQ-DATA-011: delivering every message twice gives the same stored state", async () => {
    scriptTwoPages();
    await runScheduled(h.Deps, OPENALEX_CRON);
    const deliveries = await h.Drain();
    const once = snapshot(h);

    const twice = createHarness();
    twice.SetOpenAlexPages([
      openAlexPage([makeWork(1), makeWork(2)], "cursor-2"),
      openAlexPage([makeWork(3)], null),
    ]);
    await runScheduled(twice.Deps, OPENALEX_CRON);
    const doubled = await twice.Drain({ Duplicate: true });

    expect(doubled).toBe(deliveries * 2);
    expect(snapshot(twice)).toEqual(once);
    expect(twice.OpenAlexRequests).toHaveLength(2);
  });

  it("REQ-DATA-011: the log marks each message completed after one claim", async () => {
    scriptTwoPages();
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain({ Duplicate: true });

    const rows = h.Database.Raw.prepare(
      "SELECT message_id, status, attempts, dead_letter FROM queue_message_log ORDER BY message_id",
    ).all();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => (r as { status: string }).status === "completed")).toBe(true);
    expect(rows.every((r) => (r as { attempts: number }).attempts === 1)).toBe(true);
  });

  it("REQ-DATA-011: a message carries IDs and a page number, nothing else", async () => {
    scriptTwoPages();
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();
    for (const { body } of h.Queue.sent) {
      expect(Object.keys((body as { Ids: object }).Ids).sort()).toEqual([
        "Page",
        "RunId",
        "Source",
      ]);
      expect(JSON.stringify(body).length).toBeLessThan(300);
    }
  });

  it("REQ-DATA-011: a page of a closed run is skipped and nothing is stored", async () => {
    scriptTwoPages();
    await runScheduled(h.Deps, OPENALEX_CRON);
    h.Clock.Now = "2026-10-30T13:00:00.000Z";
    await startRun(h.Deps, "openalex"); // closes the stuck run, starts another
    h.SetOpenAlexPages([openAlexPage([makeWork(9)], null)]);
    await h.Drain();

    expect(h.Count("publication")).toBe(1);
    expect(h.OpenAlexRequests).toHaveLength(1);
  });
});

describe("REQ-DATA-001: failed items are recorded and do not stop the run", () => {
  it("REQ-DATA-001: one broken work leaves the run partial and the rest is stored", async () => {
    h.SetOpenAlexPages([openAlexPage([makeWork(1), makeBrokenWork(), makeWork(2)], null)]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();

    const run = h.Run();
    expect(run["status"]).toBe("partial");
    // The window was fetched to its end, so it moves on; the item is in the report (ADR 0197).
    expect(run["cursor"]).toBe("2026-10-30");
    expect(JSON.parse(run["counts_json"] as string)).toMatchObject({ Created: 2, Failed: 1 });
    expect(JSON.parse(run["failures_json"] as string)).toHaveLength(1);
    expect(h.Count("publication")).toBe(2);
  });

  it("REQ-DATA-009: a run that finished its window moves it on, also with a failed item", async () => {
    h.SetOpenAlexPages([openAlexPage([makeWork(1)], null)]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();
    expect(h.Run()["cursor"]).toBe("2026-10-30");

    h.Clock.Now = "2026-10-31T06:00:00.000Z";
    h.SetOpenAlexPages([openAlexPage([makeWork(2), makeBrokenWork()], null)]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();
    expect(h.Run()["status"]).toBe("partial");

    h.Clock.Now = "2026-11-01T06:00:00.000Z";
    h.SetOpenAlexPages([openAlexPage([makeWork(2)], null)]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();
    // Based on the last window that was fetched to its end (2026-10-31), minus the overlap.
    expect(h.Run()["window_from"]).toBe("2026-10-29");
    expect(h.Run()["status"]).toBe("succeeded");
  });

  it("REQ-DATA-009: a run stops at the page cap and is marked partial", async () => {
    const capped = createHarness({ MaxPagesPerRun: 2, OpenAlexTailPagesPerRun: 0 });
    capped.SetOpenAlexPages([
      openAlexPage([makeWork(1)], "c2"),
      openAlexPage([makeWork(2)], "c3"),
      openAlexPage([makeWork(3)], "c4"),
    ]);
    await runScheduled(capped.Deps, OPENALEX_CRON);
    await capped.Drain();

    const run = capped.Run();
    expect(run["pages_done"]).toBe(2);
    expect(run["status"]).toBe("partial");
    expect(run["failures_json"]).toContain("page cap of 2");
    expect(capped.Count("publication")).toBe(2);
  });
});

describe("REQ-DATA-011: dead-lettered messages are counted and can be replayed", () => {
  it("REQ-DATA-011: a page that keeps failing lands in the dead-letter queue and closes the run as failed", async () => {
    h.SetOpenAlexPages([
      new Error("OpenAlex down"),
      new Error("OpenAlex down"),
      new Error("OpenAlex down"),
      new Error("OpenAlex down"),
    ]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain({ MaxRetries: 3 });

    expect(h.Queue.deadLettered).toHaveLength(1);
    const log = h.Database.Raw.prepare(
      "SELECT status, dead_letter, last_error FROM queue_message_log",
    ).get() as Record<string, unknown>;
    expect(log["status"]).toBe("dead-lettered");
    expect(log["dead_letter"]).toBe(1);
    // The cause of the last attempt is kept next to the generic reason.
    expect(log["last_error"]).toMatch(/^retries exhausted; last error: .*OpenAlex down/);
    const run = h.Run();
    expect(run["status"]).toBe("failed");
    expect(run["cursor"]).toBeNull();
    expect(JSON.parse(run["counts_json"] as string)).toMatchObject({ DeadLettered: 1 });
  });

  it("REQ-DATA-011: replaying a dead-lettered message finishes the run without duplicates", async () => {
    h.SetOpenAlexPages([new Error("x"), new Error("x"), new Error("x"), new Error("x")]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain({ MaxRetries: 3 });
    const messageId = (h.Queue.deadLettered[0] as { MessageId: string }).MessageId;

    h.SetOpenAlexPages([openAlexPage([makeWork(1), makeWork(2)], null)]);
    expect(await replayDeadLetter(h.Deps, messageId)).toBe("replayed");
    await h.Drain();

    expect(h.Run()["status"]).toBe("succeeded");
    expect(h.Count("publication")).toBe(2);

    // A second replay of the same message is refused and changes nothing.
    expect(await replayDeadLetter(h.Deps, messageId)).toBe("not-dead-lettered");
    await h.Drain();
    expect(h.Count("publication")).toBe(2);
    expect(h.Count("queue_message_log")).toBe(1);
  });

  it("REQ-DATA-011 AC4: a dead-lettered candidate run goes back to the queue of the runs", async () => {
    const own = createHarness({}, { Candidate: {} });
    if (!own.Deps.Candidate) throw new Error("the candidate pipeline is not configured");
    const runs = new FakeQueue();
    own.Deps.Candidate.Runs = { Queue: runs, DailyLimit: 1, PerMinute: 1, SearchReady: true };
    const envelope = candidateRunEnvelope("cand_1");
    own.Database.Raw.prepare(
      `INSERT INTO queue_message_log (id, message_id, type, schema_version, status, dead_letter,
         updated_at, created_at, payload_json)
       VALUES ('qml_1', ?, 'candidate.run', '1', 'dead-lettered', 1, '2026-10-30', '2026-10-30', ?)`,
    ).run(envelope.MessageId, JSON.stringify(envelope));
    expect(await replayDeadLetter(own.Deps, envelope.MessageId)).toBe("replayed");
    expect([runs.size, own.Queue.size]).toEqual([1, 0]);
  });

  it("REQ-DATA-011: replaying an unknown message does nothing", async () => {
    expect(await replayDeadLetter(h.Deps, "fetch:nope:0")).toBe("unknown-message");
    expect(h.Queue.size).toBe(0);
  });

  it("REQ-DATA-011: a message that is not a valid envelope is retried, dead-lettered, and acknowledged", async () => {
    await h.Queue.send({ hello: "world" });
    await h.Drain({ MaxRetries: 1 });

    expect(h.Queue.deadLettered).toHaveLength(1);
    expect(h.Queue.size).toBe(0);
    expect(h.Count("queue_message_log")).toBe(0);
  });
});

describe("REQ-DATA-002: arXiv runs page by date and respect the delay", () => {
  it("REQ-DATA-002: pages continue while full and wait three seconds before the next page", async () => {
    const paged = createHarness({ PageSize: 2 });
    paged.SetArxivPages([
      arxivPage([makeEntry(1, "2026-10-29T10:00:00Z"), makeEntry(2, "2026-10-29T09:00:00Z")]),
      arxivPage([makeEntry(3, "2026-10-28T10:00:00Z")], 1),
    ]);
    await runScheduled(paged.Deps, ARXIV_CRON);
    await paged.Drain();

    // One week of submission days at a time, back to the 90-day limit of 2026-08-01 (ADR 0197).
    expect(paged.ArxivRequests.slice(0, 3)).toEqual([
      { Start: 0, MaxResults: 2, SubmittedFrom: "2026-10-24", SubmittedTo: "2026-10-30" },
      { Start: 2, MaxResults: 2, SubmittedFrom: "2026-10-24", SubmittedTo: "2026-10-30" },
      { Start: 0, MaxResults: 2, SubmittedFrom: "2026-10-17", SubmittedTo: "2026-10-23" },
    ]);
    expect(paged.ArxivRequests).toHaveLength(14);
    expect(paged.ArxivRequests.at(-1)?.SubmittedFrom).toBe("2026-08-01");
    expect(new Set(paged.Queue.sent.slice(1).map((s) => s.delaySeconds))).toEqual(new Set([3]));
    expect(paged.Count("publication")).toBe(3);
    expect(paged.Run()["status"]).toBe("succeeded");
  });

  it("REQ-DATA-002: an entry updated before the window ends its range and is not stored", async () => {
    const paged = createHarness({ PageSize: 2 });
    paged.SetArxivPages([
      arxivPage([makeEntry(1, "2026-10-29T10:00:00Z"), makeEntry(2, "2026-07-15T10:00:00Z")]),
    ]);
    await runScheduled(paged.Deps, ARXIV_CRON);
    await paged.Drain();

    // No second page of the first range: every later request starts a range.
    expect(paged.ArxivRequests).toHaveLength(13);
    expect(paged.ArxivRequests.every((request) => request.Start === 0)).toBe(true);
    expect(paged.Count("publication")).toBe(1);
    expect(paged.Run()["status"]).toBe("succeeded");
  });
});

describe("REQ-DATA-009: a run that stops at the page cap is continued by the next run", () => {
  it("REQ-DATA-009: no run stores a work dated after its own day", async () => {
    const future = { ...makeWork(2), publication_date: "2026-11-02" };
    h.SetOpenAlexPages([openAlexPage([makeWork(1), future], null)]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();

    // The run day is 2026-10-30: the work dated 2 November is skipped and counted.
    expect(h.Count("publication")).toBe(1);
    expect(JSON.parse(h.Run()["counts_json"] as string)).toMatchObject({
      Fetched: 2,
      Created: 1,
      Skipped: 1,
      Failed: 0,
    });
  });

  it("REQ-DATA-009: no run stores a work dated more than 90 days before its own day", async () => {
    h.SetOpenAlexPages([
      openAlexPage(
        [
          { ...makeWork(1), publication_date: "2026-07-31" },
          { ...makeWork(2), publication_date: "2026-08-01" },
        ],
        null,
      ),
    ]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();

    // 2026-08-01 is 90 days before 2026-10-30.
    expect(h.Count("publication")).toBe(1);
    expect(JSON.parse(h.Run()["counts_json"] as string)).toMatchObject({ Created: 1, Skipped: 1 });
  });

  it("REQ-DATA-002: an arXiv run continues at the saved offset without storing an entry twice", async () => {
    const a = createHarness({ PageSize: 2, MaxPagesPerRun: 1 });
    a.SetArxivPages([
      arxivPage([makeEntry(1, "2026-10-29T10:00:00Z"), makeEntry(2, "2026-10-29T09:00:00Z")]),
      arxivPage([makeEntry(2, "2026-10-29T09:00:00Z"), makeEntry(3, "2026-10-28T09:00:00Z")], 1),
    ]);
    await runScheduled(a.Deps, ARXIV_CRON);
    await a.Drain();
    expect(a.Run()["status"]).toBe("partial");
    expect(a.Run()["page_cursor"]).toBe("2026-10-30:2");

    a.Clock.Now = "2026-10-31T07:30:00.000Z";
    await runScheduled(a.Deps, ARXIV_CRON);
    await a.Drain();

    expect(a.ArxivRequests.map((request) => request.Start)).toEqual([0, 2]);
    expect(a.Count("publication")).toBe(3);
  });

  it("REQ-DATA-009: an arXiv chain whose window begins before the 90-day limit restarts at offset 0", async () => {
    const a = createHarness({ PageSize: 2, MaxPagesPerRun: 1, BackfillDays: 90 });
    a.SetArxivPages([
      arxivPage([makeEntry(1, "2026-10-29T10:00:00Z"), makeEntry(2, "2026-10-29T09:00:00Z")]),
      arxivPage([makeEntry(3, "2026-11-04T09:00:00Z"), makeEntry(4, "2026-08-05T09:00:00Z")]),
    ]);
    await runScheduled(a.Deps, ARXIV_CRON);
    await a.Drain();
    expect(a.Run()["page_cursor"]).toBe("2026-10-30:2");

    // 2026-08-07 is 90 days before 2026-11-05; the first window began 2026-08-01.
    a.Deps.Config.MaxPagesPerRun = 50;
    a.Clock.Now = "2026-11-05T07:30:00.000Z";
    await runScheduled(a.Deps, ARXIV_CRON);
    await a.Drain();

    expect(a.ArxivRequests.every((request) => request.Start === 0)).toBe(true);
    // The fresh window starts at the 90-day limit: the entry from 2026-08-05 is not stored.
    expect(a.Count("publication")).toBe(3);
    expect(a.Run()["window_from"]).toBe("2026-08-07");
    expect(a.Run()["status"]).toBe("succeeded");
  });
});

describe("REQ-DATA-009: arXiv measures the date of the first version", () => {
  it("REQ-DATA-009: an old preprint with a recent new version is not stored, a recent one is updated", async () => {
    const a = createHarness();
    // Preprint 1 was submitted in 2025 and updated yesterday; 2 is recent.
    a.SetArxivPages([
      arxivPage([
        makeEntry(1, "2026-10-29T10:00:00Z", "2025-03-01T10:00:00Z"),
        makeEntry(2, "2026-10-29T09:00:00Z", "2026-10-20T09:00:00Z"),
      ]),
    ]);
    await runScheduled(a.Deps, ARXIV_CRON);
    await a.Drain();

    expect(a.Count("publication")).toBe(1);
    expect(JSON.parse(a.Run()["counts_json"] as string)).toMatchObject({
      Fetched: 2,
      Created: 1,
      Skipped: 1,
    });

    // The recent preprint gets a second version the next day: its record is updated.
    a.Clock.Now = "2026-10-31T07:30:00.000Z";
    a.SetArxivPages([
      arxivPage([
        {
          ...makeEntry(2, "2026-10-30T09:00:00Z", "2026-10-20T09:00:00Z"),
          id: "http://arxiv.org/abs/2410.00002v2",
        },
      ]),
    ]);
    await runScheduled(a.Deps, ARXIV_CRON);
    await a.Drain();
    expect(a.Count("publication")).toBe(1);
    expect(JSON.parse(a.Run()["counts_json"] as string)).toMatchObject({ Created: 0, Updated: 1 });
  });
});

describe("REQ-TEST-003: scheduled ingestion tests never reach the network", () => {
  it("REQ-TEST-003: the global fetch stays unused through a full run", async () => {
    scriptTwoPages();
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("REQ-DATA-009: pages of a run are stored in order", () => {
  it("REQ-DATA-009: a page that arrives before the page before it is stored waits and fetches nothing", async () => {
    scriptTwoPages();
    const started = await runScheduled(h.Deps, OPENALEX_CRON);
    const runId = (started as { RunId: string }).RunId;
    const early = fetchPageEnvelope(runId, "openalex", 1);

    await expect(handleFetchPage(h.Deps, early)).rejects.toThrow(/before page 0/);
    expect(h.OpenAlexRequests).toHaveLength(0);
    expect(h.Run()["pages_done"]).toBe(0);

    // Once page 0 is stored, page 1 is claimed again and continues from its cursor.
    await h.Drain();
    expect(h.OpenAlexRequests[1]).toMatchObject({ Cursor: "cursor-2" });
    expect(h.Run()["status"]).toBe("succeeded");
    expect(h.Run()["pages_done"]).toBe(2);
    expect(h.Count("publication")).toBe(3);
  });

  it("REQ-DATA-011: a page that is already counted is completed without fetching or counting it again", async () => {
    h.SetOpenAlexPages([
      openAlexPage([makeWork(1)], "cursor-2"),
      openAlexPage([makeWork(2)], "cursor-3"),
      openAlexPage([makeWork(3)], null),
    ]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    const runId = h.Run()["id"] as string;
    // Deliver page 0 and page 1 only, then replay page 0 under a fresh log row.
    await handleFetchPage(h.Deps, fetchPageEnvelope(runId, "openalex", 0));
    await handleFetchPage(h.Deps, fetchPageEnvelope(runId, "openalex", 1));
    h.Database.Raw.prepare("DELETE FROM queue_message_log WHERE message_id = ?").run(
      `fetch:${runId}:0`,
    );
    const requests = h.OpenAlexRequests.length;

    expect(await handleFetchPage(h.Deps, fetchPageEnvelope(runId, "openalex", 0))).toBe("skipped");
    expect(h.OpenAlexRequests).toHaveLength(requests);
    expect(h.Run()["pages_done"]).toBe(2);
  });

  it("REQ-DATA-011: a failed page is retried with a delay, not at once", async () => {
    h.SetOpenAlexPages([new Error("upstream 503"), openAlexPage([makeWork(1)], null)]);
    await runScheduled(h.Deps, OPENALEX_CRON);
    await h.Drain();

    expect(h.Queue.retries).toHaveLength(1);
    expect(h.Queue.retries[0]?.delaySeconds).toBeGreaterThanOrEqual(24);
    expect(h.Run()["status"]).toBe("succeeded");
  });
});
