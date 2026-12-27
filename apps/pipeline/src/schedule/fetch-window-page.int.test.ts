import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runScheduled } from "./run-scheduled.js";
import { type ArxivEntry } from "../collectors/arxiv/types.js";
import { type OpenAlexWork } from "../collectors/openalex/types.js";
import { arxivFeed, openAlexFeed } from "../test/fake-sources.js";
import {
  createHarness,
  makeBrokenWork,
  makeEntry,
  makeWork,
  type Harness,
} from "../test/harness.js";
import { shiftDays } from "./window.js";

const OPENALEX_CRON = "0 6 * * *";
const ARXIV_CRON = "30 7 * * *";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("REQ-TEST-003: unexpected network fetch"))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function runDay(h: Harness, cron: string, day: string): Promise<Record<string, unknown>> {
  h.Clock.Now = `${day}T06:00:00.000Z`;
  await runScheduled(h.Deps, cron);
  await h.Drain();
  return h.Run();
}

function storedIds(h: Harness, column: "doi" | "arxiv_id"): string[] {
  const rows = h.Database.Raw.prepare(`SELECT ${column} AS id FROM publication ORDER BY id`).all();
  return (rows as Array<{ id: string }>).map((row) => row.id);
}

describe("REQ-DATA-009: a long OpenAlex window (ADR 0197)", () => {
  /** Two works a day; page size 2, so a page is a day. */
  function longWindow(config: { MaxPagesPerRun: number; OpenAlexTailPagesPerRun: number }) {
    const works: OpenAlexWork[] = [];
    const publish = (day: string) => {
      for (let i = 0; i < 2; i++) {
        works.push({ ...makeWork(works.length + 1), publication_date: day });
      }
    };
    for (let day = "2026-10-16"; day <= "2026-10-30"; day = shiftDays(day, 1)) {
      publish(day);
    }
    const h = createHarness({ PageSize: 2, ...config });
    const feed = openAlexFeed(() => works, 2);
    const requests: Array<Parameters<typeof feed>[0]> = [];
    h.Deps.Sources.FetchOpenAlexPage = (request) => {
      requests.push(request);
      return feed(request);
    };
    return { h, works, publish, requests };
  }

  function storedDays(h: Harness): string[] {
    return (
      h.Database.Raw.prepare(
        "SELECT DISTINCT published_at AS day FROM publication ORDER BY day",
      ).all() as Array<{ day: string }>
    ).map((row) => row.day);
  }

  it("REQ-DATA-009: a run stores the newest days first and then the oldest days of the window", async () => {
    const { h } = longWindow({ MaxPagesPerRun: 2, OpenAlexTailPagesPerRun: 3 });
    const run = await runDay(h, OPENALEX_CRON, "2026-10-30");

    expect(run["status"]).toBe("partial");
    expect(run["pages_done"]).toBe(5);
    expect(run["cursor"]).toBeNull();
    expect(storedDays(h)).toEqual([
      "2026-10-16",
      "2026-10-17",
      "2026-10-18",
      "2026-10-29",
      "2026-10-30",
    ]);
  });

  it("REQ-DATA-009: every later run stores new works and continues the rest until the window is complete", async () => {
    const { h, works, publish } = longWindow({ MaxPagesPerRun: 2, OpenAlexTailPagesPerRun: 3 });
    let day = "2026-10-30";
    let run = await runDay(h, OPENALEX_CRON, day);
    let runs = 1;
    while (run["cursor"] === null && runs < 10) {
      day = shiftDays(day, 1);
      publish(day);
      run = await runDay(h, OPENALEX_CRON, day);
      runs += 1;
      // Works of the day itself never wait for the rest of the window.
      expect(storedDays(h)).toContain(day);
    }

    expect(run["status"]).toBe("succeeded");
    // Fourteen days for the tail, three a run.
    expect(runs).toBe(5);
    expect(h.Count("publication")).toBe(works.length);
    // The window ends on the day it began being fetched, so the next one overlaps the later days.
    expect(run["cursor"]).toBe("2026-10-30");
    expect((await runDay(h, OPENALEX_CRON, "2026-11-04"))["window_from"]).toBe("2026-10-28");
  });

  it("REQ-DATA-009: a failed item neither stops the window nor makes it start again", async () => {
    const { h, works } = longWindow({ MaxPagesPerRun: 2, OpenAlexTailPagesPerRun: 7 });
    works.push({ ...makeBrokenWork(), publication_date: "2026-10-30" });
    const first = await runDay(h, OPENALEX_CRON, "2026-10-30");
    expect(first["status"]).toBe("partial");
    expect(JSON.parse(first["counts_json"] as string)).toMatchObject({ Failed: 1 });

    works.splice(works.length - 1);
    const second = await runDay(h, OPENALEX_CRON, "2026-10-31");
    expect(second["cursor"]).toBe("2026-10-30");
    expect(h.Count("publication")).toBe(works.length);
  });

  it("REQ-DATA-009: after a dead-lettered page the next run goes on at the day that was reached", async () => {
    const { h, works, requests } = longWindow({ MaxPagesPerRun: 1, OpenAlexTailPagesPerRun: 4 });
    const working = h.Deps.Sources.FetchOpenAlexPage;
    let calls = 0;
    h.Deps.Sources.FetchOpenAlexPage = (request) => {
      calls += 1;
      return calls > 4 ? Promise.reject(new Error("cursor expired")) : working(request);
    };
    expect((await runDay(h, OPENALEX_CRON, "2026-10-30"))["status"]).toBe("failed");

    h.Deps.Sources.FetchOpenAlexPage = working;
    requests.length = 0;
    await runDay(h, OPENALEX_CRON, "2026-10-31");
    // Three tail pages were stored: 16, 17, and 18 October. No saved cursor is reused.
    expect(requests[1]).toMatchObject({ FromDate: "2026-10-18", OldestFirst: true });
    expect(requests[1]?.Cursor).toBeUndefined();

    let day = "2026-11-01";
    while (h.Run()["cursor"] === null && day < "2026-11-10") {
      await runDay(h, OPENALEX_CRON, day);
      day = shiftDays(day, 1);
    }
    expect(h.Count("publication")).toBe(works.length);
  });

  it("REQ-DATA-009: a cursor saved in the old request format starts the window again", async () => {
    const { h, requests } = longWindow({ MaxPagesPerRun: 2, OpenAlexTailPagesPerRun: 3 });
    await runDay(h, OPENALEX_CRON, "2026-10-30");
    h.Database.Raw.prepare("UPDATE ingestion_run SET page_cursor = 'IlsxNzk0Il0i'").run();
    requests.length = 0;
    await runDay(h, OPENALEX_CRON, "2026-10-31");
    expect(requests[0]?.FromDate).toBe("2026-10-17");
    expect(requests[0]?.Cursor).toBeUndefined();
  });

  it("REQ-DATA-009: a window is replaced once its unread days are past the 90-day limit", async () => {
    const { h, requests } = longWindow({ MaxPagesPerRun: 2, OpenAlexTailPagesPerRun: 3 });
    await runDay(h, OPENALEX_CRON, "2026-10-30");
    requests.length = 0;
    await runDay(h, OPENALEX_CRON, "2027-02-01");
    expect(requests.some((request) => request.OldestFirst)).toBe(false);
    expect(h.Run()["window_end"]).toBe("2027-02-01");
  });
});

describe("REQ-DATA-002: arXiv never needs an offset of 10,000 (ADR 0197)", () => {
  /** Entries outside the categories are read and skipped, so a large feed stays quick to test. */
  function outOfScope(n: number, submitted: string): ArxivEntry {
    return {
      ...makeEntry(n, `${submitted}T10:00:00Z`),
      categories: ["math.AG"],
      primaryCategory: "math.AG",
    };
  }

  function arxivHarness(entries: ArxivEntry[], maxPages: number) {
    const h = createHarness({ MaxPagesPerRun: maxPages, BackfillDays: 90 });
    const feed = arxivFeed(() => entries);
    const starts: number[] = [];
    h.Deps.Sources.FetchArxivPage = (request) => {
      starts.push(request.Start);
      return feed(request);
    };
    return { h, starts };
  }

  it("REQ-DATA-002: a window of more than 10,000 preprints is read to its end", async () => {
    const entries = Array.from({ length: 10_800 }, (_, i) =>
      outOfScope(i, shiftDays("2026-10-30", -(i % 90))),
    );
    entries.push(makeEntry(99_999, "2026-08-02T10:00:00Z"));
    const { h, starts } = arxivHarness(entries, 200);
    const run = await runDay(h, ARXIV_CRON, "2026-10-30");

    expect(run["status"]).toBe("succeeded");
    expect(JSON.parse(run["counts_json"] as string)).toMatchObject({ Fetched: entries.length });
    expect(storedIds(h, "arxiv_id")).toHaveLength(1);
    expect(Math.max(...starts)).toBeLessThan(1_000);
  });

  it("REQ-DATA-002: a range with more than 10,000 preprints is reported and does not block the rest", async () => {
    const entries = Array.from({ length: 10_100 }, (_, i) => outOfScope(i, "2026-10-29"));
    entries.push(makeEntry(99_999, "2026-10-10T10:00:00Z"));
    const { h, starts } = arxivHarness(entries, 200);
    const run = await runDay(h, ARXIV_CRON, "2026-10-30");

    expect(Math.max(...starts)).toBe(9_900);
    expect(run["status"]).toBe("partial");
    expect(run["failures_json"]).toContain("more than 10000 preprints");
    expect(run["cursor"]).toBe("2026-10-30");
    expect(storedIds(h, "arxiv_id")).toHaveLength(1);
  });

  it("REQ-DATA-002: a new version of an older preprint is found in the range it was submitted in", async () => {
    const entries = [makeEntry(1, "2026-10-29T10:00:00Z", "2026-08-20T10:00:00Z")];
    const { h } = arxivHarness(entries, 50);
    await runDay(h, ARXIV_CRON, "2026-10-30");
    entries[0] = {
      ...makeEntry(1, "2026-10-31T09:00:00Z", "2026-08-20T10:00:00Z"),
      id: "http://arxiv.org/abs/2410.00001v2",
    };
    const run = await runDay(h, ARXIV_CRON, "2026-10-31");
    expect(JSON.parse(run["counts_json"] as string)).toMatchObject({ Created: 0, Updated: 1 });
  });

  it("REQ-DATA-009: a saved offset of the old format, such as 10000, starts the window again", async () => {
    const entries = [makeEntry(1, "2026-10-29T10:00:00Z")];
    const { h, starts } = arxivHarness(entries, 50);
    await runDay(h, ARXIV_CRON, "2026-10-29");
    h.Database.Raw.prepare(
      "UPDATE ingestion_run SET status = 'failed', cursor = NULL, page_cursor = '10000'",
    ).run();
    const run = await runDay(h, ARXIV_CRON, "2026-10-30");
    expect(starts.every((start) => start === 0)).toBe(true);
    expect(run["status"]).toBe("succeeded");
  });
});
