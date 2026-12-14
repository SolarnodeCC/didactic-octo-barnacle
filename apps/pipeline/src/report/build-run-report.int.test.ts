import { RunReportSchema } from "@roi/models";
import { describe, expect, it } from "vitest";

import { buildRunReport } from "./build-run-report.js";
import { sanitizeReason } from "./sanitize.js";
import { PdfFetchError } from "../documents/safe-fetch.js";
import { runScheduled } from "../schedule/run-scheduled.js";
import {
  createHarness,
  makeBrokenWork,
  makeWork,
  openAlexPage,
  pdfBytes,
  type Harness,
} from "../test/harness.js";

const CRON = "0 6 * * *";

async function run(h: Harness, pages: Parameters<Harness["SetOpenAlexPages"]>[0]) {
  h.SetOpenAlexPages(pages);
  await runScheduled(h.Deps, CRON);
  await h.Drain();
  return (h.Run()["id"] as string) ?? "";
}

describe("REQ-NFR-008: run report", () => {
  it("REQ-NFR-008: a finished run reports its counts, window, pages, and no failures", async () => {
    const h = createHarness();
    const id = await run(h, [openAlexPage([makeWork(1), makeWork(2)], null)]);
    const report = await buildRunReport(h.Database.Db, id, h.Clock.Now);

    expect(RunReportSchema.safeParse(report).success).toBe(true);
    expect(report).toMatchObject({
      RunId: id,
      Source: "openalex",
      Status: "succeeded",
      WindowFrom: "2026-10-16",
      PagesDone: 1,
      Counts: { Fetched: 2, Created: 2, Failed: 0 },
      Failures: [],
      DeadLetteredMessages: [],
    });
  });

  it("REQ-NFR-008: a failed item is listed with a short reason", async () => {
    const h = createHarness();
    const id = await run(h, [openAlexPage([makeWork(1), makeBrokenWork()], null)]);
    const report = await buildRunReport(h.Database.Db, id, h.Clock.Now);

    expect(report?.Status).toBe("partial");
    expect(report?.Counts.Failed).toBe(1);
    expect(report?.Failures).toHaveLength(1);
    expect((report?.Failures[0]?.Reason ?? "").length).toBeLessThanOrEqual(160);
  });

  it("REQ-NFR-008: counts incomplete records, flagged duplicates, and failed PDFs", async () => {
    const h = createHarness();
    // Without a publication date: incomplete but stored. A work without an abstract is no
    // longer fetched from OpenAlex at all (ADR 0048).
    const noDate = { ...makeWork(1), publication_date: null };
    const first = makeWork(2);
    const lookalike = { ...makeWork(3), title: first.title };
    const withPdf = makeWork(4, {
      Pdf: { Url: "https://repo.example.org/a.pdf", License: "cc-by" },
    });
    h.SetPdfs({
      "https://repo.example.org/a.pdf": new PdfFetchError(
        "content type is not application/pdf",
        "not-pdf",
        true,
      ),
    });
    const id = await run(h, [openAlexPage([noDate, first, lookalike, withPdf], null)]);
    const report = await buildRunReport(h.Database.Db, id, h.Clock.Now);

    expect(report?.DataQuality).toEqual({
      IncompleteRecords: 1,
      DuplicatesFlagged: 1,
      FailedPdfs: 1,
    });
  });

  it("REQ-NFR-008: lists the dead-lettered messages of the run", async () => {
    const h = createHarness();
    const boom = () => new Error("OpenAlex down");
    const id = await run(h, [boom(), boom(), boom(), boom()]);
    const report = await buildRunReport(h.Database.Db, id, h.Clock.Now);

    expect(report?.Status).toBe("failed");
    expect(report?.Counts.DeadLettered).toBe(1);
    expect(report?.DeadLetteredMessages).toEqual([`fetch:${id}:0`]);
  });

  it("REQ-NFR-008: a PDF that works does not count as a failed PDF", async () => {
    const h = createHarness();
    h.SetPdfs({ "https://repo.example.org/a.pdf": pdfBytes("ok") });
    const id = await run(h, [
      openAlexPage(
        [makeWork(1, { Pdf: { Url: "https://repo.example.org/a.pdf", License: "cc-by" } })],
        null,
      ),
    ]);
    expect((await buildRunReport(h.Database.Db, id, h.Clock.Now))?.DataQuality.FailedPdfs).toBe(0);
  });

  it("REQ-NFR-008: an unknown run has no report", async () => {
    const h = createHarness();
    expect(await buildRunReport(h.Database.Db, "run_nope", h.Clock.Now)).toBeNull();
  });
});

/** The SQL of every statement prepared on `db`. */
function recordingDb(db: Harness["Database"]["Db"]): {
  db: Harness["Database"]["Db"];
  sql: string[];
} {
  const sql: string[] = [];
  const recording = new Proxy(db, {
    get(target, property) {
      if (property === "prepare") {
        return (text: string) => {
          sql.push(text);
          return target.prepare(text);
        };
      }
      const value: unknown = Reflect.get(target, property);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  return { db: recording, sql };
}

describe("REQ-NFR-019: the run report of an alert reads its run's window by index (ADR 0146)", () => {
  it("REQ-NFR-019: no statement of the run report scans a table or reads every completed message, as SQLite without table statistics would", async () => {
    const h = createHarness();
    const boom = () => new Error("OpenAlex down");
    const id = await run(h, [boom(), boom(), boom(), boom()]);
    const { db, sql } = recordingDb(h.Database.Db);

    const report = await buildRunReport(db, id, h.Clock.Now);

    expect(report?.DeadLetteredMessages).toEqual([`fetch:${id}:0`]);
    const plans = sql.map((text) => {
      const parameters = (text.match(/\?/gu) ?? []).map(() => "x");
      const plan = (
        h.Database.Raw.prepare(`EXPLAIN QUERY PLAN ${text}`).all(...parameters) as Array<{
          detail: string;
        }>
      )
        .map((row) => row.detail)
        .join("; ");
      return { text, plan };
    });
    for (const { text, plan } of plans) {
      expect(plan, text).not.toMatch(
        /\bSCAN (publication|title_author_review|queue_message_log)\b/u,
      );
    }
    const plan = (needle: string) => plans.find(({ text }) => text.includes(needle))?.plan ?? "";
    expect(plan("FROM publication WHERE completeness")).toMatch(
      /publication_incomplete_updated_idx/u,
    );
    expect(plan("FROM title_author_review")).toMatch(/title_author_review_created_idx/u);
    const failedPdfs = plan("SELECT COUNT(*) AS n FROM queue_message_log");
    expect(failedPdfs).toMatch(/queue_message_log_type_updated_idx/u);
    expect(failedPdfs).not.toMatch(/queue_message_log_status_idx/u);
  });
});

describe("REQ-NFR-019: failure reasons are shortened before they leave the pipeline", () => {
  it("REQ-NFR-019: replaces links and long tokens, collapses whitespace, and caps the length", () => {
    const text = sanitizeReason(
      "failed   fetching https://api.example.org/x?token=abc123  with id fake_value_0123456789abcdefghijklmnopqrstuvwxyz " +
        "and a very long tail ".repeat(20),
    );
    expect(text).not.toContain("https://");
    expect(text).not.toContain("fake_value_0123456789");
    expect(text).toContain("[link]");
    expect(text).toContain("[token]");
    expect(text).not.toMatch(/\s{2,}/);
    expect(text.length).toBeLessThanOrEqual(160);
  });

  it("REQ-NFR-021: breaks @mentions so an alert issue notifies nobody", () => {
    expect(sanitizeReason("title mentions @octocat and a@b")).toBe(
      "title mentions @\u200boctocat and a@\u200bb",
    );
  });

  it("REQ-NFR-019: leaves a short plain reason as it is", () => {
    expect(sanitizeReason("UNIQUE constraint failed")).toBe("UNIQUE constraint failed");
  });
});
