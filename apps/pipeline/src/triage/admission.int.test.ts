import { FakeWorkersAi } from "@roi/models";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { admitDay } from "./admission.js";
import { type AlertEvent } from "../alerts/types.js";
import { ADMISSION_CRON } from "../config.js";
import { type PipelineDeps } from "../queue/deps.js";
import { runScheduled } from "../schedule/run-scheduled.js";
import { createHarness, makeWork, openAlexPage, type Harness } from "../test/harness.js";

const OPENALEX_CRON = "0 6 * * *";
/** The harness clock starts at 06:00 on this day; triage decisions are made then. */
const DAY = "2026-10-30";
const TRIAGED_AT = `${DAY}T06:00:00.000Z`;
const ADMISSION_AT = `${DAY}T11:00:00.000Z`;

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("REQ-TEST-003: unexpected network fetch"))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

type Seed = { Score?: number; PublishedAt?: string; CreatedAt?: string };

/** Stores `count` publications and gives each a passing triage decision awaiting admission. */
async function setup(
  count: number,
  options: { DailyLimit?: number; BudgetEur?: number; Seeds?: Seed[]; Extraction?: boolean } = {},
): Promise<{ h: Harness; ids: string[] }> {
  const h = createHarness(
    {},
    {
      Triage: {
        Ai: new FakeWorkersAi([]),
        Send: false,
        ...(options.DailyLimit === undefined ? {} : { DailyLimit: options.DailyLimit }),
        ...(options.BudgetEur === undefined ? {} : { BudgetEur: options.BudgetEur }),
      },
      ...(options.Extraction ? { Extraction: { Ai: new FakeWorkersAi([]) } } : {}),
    },
  );
  h.SetOpenAlexPages([
    openAlexPage(
      Array.from({ length: count }, (_, i) => makeWork(i + 1)),
      null,
    ),
  ]);
  await runScheduled(h.Deps, OPENALEX_CRON);
  await h.Drain();
  const ids = (
    h.Database.Raw.prepare("SELECT id FROM publication ORDER BY id").all() as Array<{ id: string }>
  ).map((row) => row.id);
  ids.forEach((id, index) => seedDecision(h, id, options.Seeds?.[index] ?? {}));
  h.Clock.Now = ADMISSION_AT;
  return { h, ids };
}

function seedDecision(h: Harness, publicationId: string, seed: Seed): void {
  const raw = h.Database.Raw;
  if (seed.PublishedAt) {
    raw
      .prepare("UPDATE publication SET published_at = ? WHERE id = ?")
      .run(seed.PublishedAt, publicationId);
  }
  const created = seed.CreatedAt ?? TRIAGED_AT;
  raw
    .prepare(
      `INSERT INTO triage_decision (id, publication_id, run_id, status, accepted, score, reason,
         signal_named_party, signal_stated_harm, signal_trigger, signal_existing_alternative,
         signal_adoptable, notes, model, prompt_version, admitted_on, created_at, updated_at)
       VALUES (?, ?, 'run_seed', 'awaiting-admission', 0, ?, NULL, 1, 1, 1, 0, 0, NULL,
         '@cf/google/gemma-4-26b-a4b-it', 'triage@2', NULL, ?, ?)`,
    )
    .run(`tri_${publicationId}`, publicationId, seed.Score ?? 0.6, created, created);
}

type Row = {
  publication_id: string;
  status: string;
  accepted: number;
  reason: string | null;
  admitted_on: string | null;
};

function decisions(h: Harness): Map<string, Row> {
  const rows = h.Database.Raw.prepare(
    "SELECT publication_id, status, accepted, reason, admitted_on FROM triage_decision",
  ).all() as Row[];
  return new Map(rows.map((row) => [row.publication_id, row]));
}

function admittedIds(h: Harness): string[] {
  return [...decisions(h).values()]
    .filter((row) => row.accepted === 1)
    .map((row) => row.publication_id)
    .sort();
}

function runCounts(h: Harness): Record<string, number> {
  const row = h.Database.Raw.prepare(
    "SELECT counts_json FROM processing_run WHERE kind = 'daily' AND day = ?",
  ).get(DAY) as { counts_json: string } | undefined;
  return JSON.parse(row?.counts_json ?? "{}") as Record<string, number>;
}

/** Gives the publication a PDF URL with a license that allows storage (REQ-DATA-010). */
function withStorablePdf(h: Harness, publicationId: string): void {
  h.Database.Raw.prepare(
    "UPDATE source_record SET pdf_url = 'https://repo.example.org/p.pdf', pdf_license = 'cc-by' WHERE publication_id = ?",
  ).run(publicationId);
}

function withDocument(h: Harness, publicationId: string, status: string): void {
  h.Database.Raw.prepare(
    "INSERT INTO document (id, publication_id, pdf_r2_key, content_hash, license, status, stored_at) VALUES (?, ?, ?, ?, 'cc-by', ?, ?)",
  ).run(
    `doc_${publicationId}`,
    publicationId,
    `pdfs/${publicationId}.pdf`,
    `hash_${publicationId}`,
    status,
    TRIAGED_AT,
  );
}

function withPdfMessage(h: Harness, publicationId: string, status: string): void {
  h.Database.Raw.prepare(
    "INSERT INTO queue_message_log (id, message_id, type, schema_version, status, attempts, dead_letter, updated_at, created_at) VALUES (?, ?, 'document.ingest', '1', ?, 1, 0, ?, ?)",
  ).run(
    `qml_document:${publicationId}`,
    `document:${publicationId}`,
    status,
    TRIAGED_AT,
    TRIAGED_AT,
  );
}

describe("REQ-PROC-005: daily admission to extraction", () => {
  it("REQ-PROC-005: AC2 admits at most the daily limit; the rest get daily-limit and are considered again the next day", async () => {
    const { h, ids } = await setup(5, { DailyLimit: 2 });
    const result = await admitDay(h.Deps, DAY);

    expect(result).toMatchObject({
      Outcome: "admitted",
      Counts: { Admitted: 2, DeferredDailyLimit: 3 },
    });
    const rows = decisions(h);
    const admitted = ids.filter((id) => rows.get(id)?.accepted === 1);
    expect(admitted).toHaveLength(2);
    for (const id of admitted) {
      expect(rows.get(id)).toMatchObject({
        status: "decided",
        reason: "accepted",
        admitted_on: DAY,
      });
    }
    for (const id of ids.filter((id) => !admitted.includes(id))) {
      expect(rows.get(id)).toMatchObject({
        status: "awaiting-admission",
        reason: "daily-limit",
        accepted: 0,
      });
    }
    expect(
      h.Database.Raw.prepare(
        "SELECT day, daily_limit, admitted, deferred FROM admission_day",
      ).all(),
    ).toEqual([{ day: DAY, daily_limit: 2, admitted: 2, deferred: 3 }]);

    // The next day the deferred publications are ranked again.
    h.Clock.Now = "2026-10-31T11:00:00.000Z";
    await admitDay(h.Deps, "2026-10-31");
    expect(admittedIds(h)).toHaveLength(4);
  });

  it("REQ-PROC-005: a repeated admission trigger admits nobody twice", async () => {
    const { h } = await setup(3, { DailyLimit: 2 });
    await runScheduled(h.Deps, ADMISSION_CRON);
    const after = decisions(h);
    expect(await admitDay(h.Deps, DAY)).toEqual({ Outcome: "already-ran", Day: DAY });
    await runScheduled(h.Deps, ADMISSION_CRON);
    expect(decisions(h)).toEqual(after);
    expect(admittedIds(h)).toHaveLength(2);
  });

  it("REQ-NFR-005: AC2 with the day's budget used up, admission admits nobody", async () => {
    const { h } = await setup(2, { BudgetEur: 0 });
    expect(await admitDay(h.Deps, DAY)).toEqual({ Outcome: "budget-stopped", Day: DAY });
    expect(admittedIds(h)).toEqual([]);
    expect(h.Database.Raw.prepare("SELECT COUNT(*) AS n FROM admission_day").get()).toEqual({
      n: 0,
    });
  });

  it("REQ-PROC-005: a decision older than the pool leaves it with daily-limit as its final reason", async () => {
    const { h, ids } = await setup(2, {
      DailyLimit: 5,
      Seeds: [{ CreatedAt: "2026-10-20T06:00:00.000Z" }, {}],
    });
    const result = await admitDay(h.Deps, DAY);

    expect(result).toMatchObject({ Counts: { Admitted: 1, ExpiredFromPool: 1 } });
    expect(decisions(h).get(ids[0] ?? "")).toMatchObject({
      status: "decided",
      reason: "daily-limit",
      accepted: 0,
    });
  });

  it("REQ-PROC-005: a publication dated after the run day is left out of the ranking", async () => {
    const { h, ids } = await setup(2, { Seeds: [{ PublishedAt: "2027-01-01" }, {}] });
    const result = await admitDay(h.Deps, DAY);

    expect(result).toMatchObject({ Counts: { Admitted: 1, FutureDated: 1 } });
    expect(decisions(h).get(ids[0] ?? "")).toMatchObject({
      status: "awaiting-admission",
      reason: null,
    });
  });
});

describe("REQ-PROC-008: ranking for the daily limit", () => {
  it("REQ-PROC-008: AC4 ranks by score, then newest publication date, then publication ID, the same way every run", async () => {
    const seeds: Seed[] = [
      { Score: 0.6, PublishedAt: "2026-10-01" },
      { Score: 0.8, PublishedAt: "2026-09-01" },
      { Score: 0.6, PublishedAt: "2026-10-20" },
      { Score: 0.6, PublishedAt: "2026-10-20" },
      { Score: 1, PublishedAt: "2026-08-01" },
    ];
    const first = await setup(5, { DailyLimit: 4, Seeds: seeds });
    await admitDay(first.h.Deps, DAY);
    const [a, b, c, d, e] = first.ids;
    // Score 1 and 0.8 first; then the two newest 0.6 by ID; the oldest 0.6 waits.
    expect(admittedIds(first.h)).toEqual([b, c, d, e].sort());
    expect(decisions(first.h).get(a ?? "")?.reason).toBe("daily-limit");

    const tie = await setup(5, { DailyLimit: 3, Seeds: seeds });
    await admitDay(tie.h.Deps, DAY);
    // Of the two equal 0.6 entries with the same date, the lower ID wins.
    const lower = [tie.ids[2] ?? "", tie.ids[3] ?? ""].sort()[0];
    expect(admittedIds(tie.h)).toEqual([tie.ids[1], tie.ids[4], lower].sort());

    const again = await setup(5, { DailyLimit: 3, Seeds: seeds });
    await admitDay(again.h.Deps, DAY);
    expect(admittedIds(again.h)).toEqual(admittedIds(tie.h));
  });
});

describe("REQ-PROC-011: admission waits for full text", () => {
  it("REQ-PROC-011: AC1 AC2 admits publications whose document state is final and holds the rest without using the limit", async () => {
    const { h, ids } = await setup(6, { DailyLimit: 10 });
    const [extracted, failed, pending, noDocument, inFlight, noPdf] = ids as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    for (const id of [extracted, failed, pending, noDocument, inFlight]) {
      withStorablePdf(h, id);
    }
    withDocument(h, extracted, "text-extracted");
    withDocument(h, failed, "text-failed");
    withDocument(h, pending, "stored");
    withPdfMessage(h, noDocument, "completed");
    withPdfMessage(h, inFlight, "processing");

    const result = await admitDay(h.Deps, DAY);

    expect(admittedIds(h)).toEqual([extracted, failed, noDocument, noPdf].sort());
    expect(result).toMatchObject({ Counts: { Admitted: 4, NotReady: 2, DeferredDailyLimit: 0 } });
    for (const id of [pending, inFlight]) {
      expect(decisions(h).get(id)).toMatchObject({ status: "awaiting-admission", reason: null });
    }
  });

  it("REQ-PROC-011: AC3 AC5 after the wait a publication is admitted on its abstract, and the run report counts it", async () => {
    const { h, ids } = await setup(2, { DailyLimit: 10 });
    const [pending, ready] = ids as [string, string];
    withStorablePdf(h, pending);
    withDocument(h, pending, "stored");

    await admitDay(h.Deps, DAY);
    expect(admittedIds(h)).toEqual([ready]);

    // The next day's run is 29 hours after the triage decision: past the 24-hour wait.
    h.Clock.Now = "2026-10-31T11:00:00.000Z";
    const result = await admitDay(h.Deps, "2026-10-31");
    expect(admittedIds(h)).toEqual([pending, ready].sort());
    expect(result).toMatchObject({ Counts: { Admitted: 1, AdmittedOnAbstractAfterWait: 1 } });
    expect(runCounts(h)).toMatchObject({
      Admitted: 1,
      NotReady: 1,
      AdmittedOnAbstractAfterWait: 0,
    });
  });

  it("REQ-PROC-011: AC4 the same input gives the same admitted set, whatever is not ready", async () => {
    const seeds: Seed[] = [{ Score: 1 }, { Score: 0.8 }, { Score: 0.6 }];
    const runs = await Promise.all(
      [0, 1].map(async () => {
        const { h, ids } = await setup(3, { DailyLimit: 1, Seeds: seeds });
        // The best-ranked publication still waits for its text, so the second one is admitted.
        withStorablePdf(h, ids[0] ?? "");
        withDocument(h, ids[0] ?? "", "stored");
        await admitDay(h.Deps, DAY);
        return { admitted: admittedIds(h), expected: [ids[1]] };
      }),
    );
    for (const run of runs) {
      expect(run.admitted).toEqual(run.expected);
    }
  });
});

/** The same deps, with alerts collected and the retraction sweep's query failing like D1 did. */
function withFailingSweep(h: Harness): { deps: PipelineDeps; alerts: AlertEvent[] } {
  return withFailingQuery(h, "retraction_handled_at IS NULL ORDER BY id");
}

/** The same deps, with alerts collected and each query that contains `fragment` failing like D1 did. */
function withFailingQuery(
  h: Harness,
  fragment: string,
): { deps: PipelineDeps; alerts: AlertEvent[] } {
  const alerts: AlertEvent[] = [];
  const db = h.Deps.Db;
  const failing = new Proxy(db, {
    get(target, property) {
      if (property === "prepare") {
        return (sql: string) => {
          if (sql.includes(fragment)) {
            throw new Error("D1_ERROR: D1 DB is overloaded.");
          }
          return target.prepare(sql);
        };
      }
      const value: unknown = Reflect.get(target, property);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  return {
    deps: {
      ...h.Deps,
      Db: failing,
      Alert: (event) => {
        alerts.push(event);
        return Promise.resolve();
      },
    },
    alerts,
  };
}

describe("REQ-PROC-010: one failing step does not hold back the day's admission (ADR 0127)", () => {
  it("REQ-PROC-010: a retraction sweep that throws still admits, raises one alert, and fails the cron", async () => {
    const { h } = await setup(3, { DailyLimit: 2 });
    const { deps, alerts } = withFailingSweep(h);

    await expect(runScheduled(deps, ADMISSION_CRON)).rejects.toThrow(/overloaded/);

    expect(admittedIds(h)).toHaveLength(2);
    expect(
      h.Database.Raw.prepare("SELECT admitted FROM admission_day WHERE day = ?").get(DAY),
    ).toEqual({ admitted: 2 });
    expect(alerts).toEqual([
      expect.objectContaining({ Type: "failed-run", Source: "admission:retraction-sweep" }),
    ]);
  });

  it("REQ-PROC-010: a clean admission cron raises no alert", async () => {
    const { h } = await setup(2);
    const alerts: AlertEvent[] = [];
    const deps: PipelineDeps = {
      ...h.Deps,
      Alert: (event) => {
        alerts.push(event);
        return Promise.resolve();
      },
    };

    await runScheduled(deps, ADMISSION_CRON);

    expect(admittedIds(h)).toHaveLength(2);
    expect(alerts).toEqual([]);
  });
});

describe("REQ-PROC-005: a day whose 11:00 admission did not complete is admitted later the same day (ADR 0128)", () => {
  const RECOVERY_CRON = "*/30 * * * *";

  function admissionRows(h: Harness): number {
    return (
      h.Database.Raw.prepare("SELECT COUNT(*) AS n FROM admission_day WHERE day = ?").get(DAY) as {
        n: number;
      }
    ).n;
  }

  it("REQ-PROC-005: a recovery trigger after 11:15 with no admission_day row admits the day", async () => {
    const { h } = await setup(3, { DailyLimit: 2 });
    h.Clock.Now = `${DAY}T11:30:00.000Z`;

    await runScheduled(h.Deps, RECOVERY_CRON);

    expect(admissionRows(h)).toBe(1);
    expect(admittedIds(h)).toHaveLength(2);
  });

  it("REQ-PROC-005: a recovery trigger after the admission ran admits nobody again", async () => {
    const { h } = await setup(3, { DailyLimit: 2 });
    await runScheduled(h.Deps, ADMISSION_CRON);
    const after = decisions(h);
    h.Clock.Now = `${DAY}T11:30:00.000Z`;

    await runScheduled(h.Deps, RECOVERY_CRON);

    expect(decisions(h)).toEqual(after);
    expect(admissionRows(h)).toBe(1);
  });

  it("REQ-PROC-005: a recovery trigger before 11:15 does not admit, so it never races the 11:00 trigger", async () => {
    const { h } = await setup(3, { DailyLimit: 2 });
    for (const time of ["10:30", "11:00"]) {
      h.Clock.Now = `${DAY}T${time}:00.000Z`;
      await runScheduled(h.Deps, RECOVERY_CRON);
    }

    expect(admissionRows(h)).toBe(0);
    expect(admittedIds(h)).toEqual([]);
  });
});

describe("REQ-PROC-010: a day whose extractions were not queued is queued again the same day (ADR 0139)", () => {
  const RECOVERY_CRON = "*/30 * * * *";
  /** The query of `queueAdmittedExtractions` that found the admitted publications. */
  const QUEUE_QUERY = "WHERE td.accepted = 1 AND p.retracted = 0";

  function extractMessages(h: Harness): string[] {
    return h.Queue.sent
      .map((message) => (message.body as { MessageId: string }).MessageId)
      .filter((id) => id.startsWith("extract:"))
      .sort();
  }

  function queuedAt(h: Harness): string | null {
    const row = h.Database.Raw.prepare(
      "SELECT extractions_queued_at AS queued FROM admission_day WHERE day = ?",
    ).get(DAY) as { queued: string | null } | undefined;
    return row?.queued ?? null;
  }

  it("REQ-PROC-010: the admission cron marks the day as queued once its extractions are sent", async () => {
    const { h } = await setup(2, { Extraction: true });
    h.Queue.sent.length = 0;

    await runScheduled(h.Deps, ADMISSION_CRON);

    expect(extractMessages(h)).toHaveLength(2);
    expect(queuedAt(h)).toBe(ADMISSION_AT);
  });

  it("REQ-PROC-010: when queueing failed after the admission, a recovery trigger after 11:15 queues the admitted extractions once", async () => {
    const { h } = await setup(3, { DailyLimit: 2, Extraction: true });
    const { deps, alerts } = withFailingQuery(h, QUEUE_QUERY);
    h.Queue.sent.length = 0;

    await expect(runScheduled(deps, ADMISSION_CRON)).rejects.toThrow(/overloaded/);

    expect(admittedIds(h)).toHaveLength(2);
    expect(extractMessages(h)).toEqual([]);
    expect(queuedAt(h)).toBeNull();
    expect(alerts).toEqual([
      expect.objectContaining({ Type: "failed-run", Source: "admission:queue-extractions" }),
    ]);

    h.Clock.Now = `${DAY}T11:30:00.000Z`;
    await runScheduled(h.Deps, RECOVERY_CRON);

    expect(extractMessages(h)).toEqual(admittedIds(h).map((id) => `extract:${id}`));
    expect(queuedAt(h)).toBe(`${DAY}T11:30:00.000Z`);
    expect(admittedIds(h)).toHaveLength(2);

    h.Clock.Now = `${DAY}T12:00:00.000Z`;
    await runScheduled(h.Deps, RECOVERY_CRON);

    expect(extractMessages(h)).toHaveLength(2);
  });
});

/** The SQL of every statement the deps prepare. */
function recordingSql(h: Harness): { deps: PipelineDeps; sql: Set<string> } {
  const sql = new Set<string>();
  const db = h.Deps.Db;
  const recording = new Proxy(db, {
    get(target, property) {
      if (property === "prepare") {
        return (text: string) => {
          sql.add(text);
          return target.prepare(text);
        };
      }
      const value: unknown = Reflect.get(target, property);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  return { deps: { ...h.Deps, Db: recording }, sql };
}

describe("REQ-PROC-005: statements of the admission cron that filter by an ID list search by the ID's index (ADR 0139)", () => {
  /** Indexes on a status, which match the whole pool or queue log instead of a few IDs. */
  const STATUS_INDEXES =
    /INDEX (queue_message_log_status_idx|triage_decision_status_created_idx)\b/u;

  it("REQ-PROC-005: no statement with an ID list searches an index on a status, as SQLite without table statistics would", async () => {
    const { h, ids } = await setup(5, { DailyLimit: 2, Extraction: true });
    // One publication of each kind the admission cron handles by ID list: retracted, with a
    // storable PDF and a finished PDF message, admitted, and deferred by the daily limit.
    h.Database.Raw.prepare("UPDATE publication SET retracted = 1 WHERE id = ?").run(ids[4]);
    withStorablePdf(h, ids[0] as string);
    withPdfMessage(h, ids[0] as string, "completed");
    const { deps, sql } = recordingSql(h);

    await runScheduled(deps, ADMISSION_CRON);

    expect(admittedIds(h)).toHaveLength(2);
    const withIdList = [...sql].filter((text) => /\bIN \(\?/u.test(text));
    expect(withIdList.length).toBeGreaterThanOrEqual(6);
    // SQLite picks the status index only for long ID lists, so each list is planned at the 50 IDs
    // the cron binds per statement on staging, not at the few IDs of this test.
    const fullList = `IN (${Array.from({ length: 50 }, () => "?").join(", ")})`;
    for (const text of withIdList) {
      const planned = text.replace(/IN \(\?(, \?)*\)/gu, fullList);
      const parameters = (planned.match(/\?/gu) ?? []).map(() => "x");
      const plan = (
        h.Database.Raw.prepare(`EXPLAIN QUERY PLAN ${planned}`).all(...parameters) as Array<{
          detail: string;
        }>
      )
        .map((row) => row.detail)
        .join("; ");
      expect(plan, text).not.toMatch(STATUS_INDEXES);
    }
  });
});

describe("REQ-PROC-010: queueing the admitted extractions reads the admitted decisions by index (ADR 0141)", () => {
  it("REQ-PROC-010: the select of admitted publications to queue neither scans publication nor sorts, as SQLite without table statistics would", async () => {
    const { h } = await setup(3, { DailyLimit: 2, Extraction: true });
    const { deps, sql } = recordingSql(h);

    await runScheduled(deps, ADMISSION_CRON);

    expect(admittedIds(h)).toHaveLength(2);
    const select = [...sql].find((text) => text.includes("'extract:' || td.publication_id"));
    expect(select).toBeDefined();
    const parameters = (select?.match(/\?/gu) ?? []).map(() => 1000);
    const plan = (
      h.Database.Raw.prepare(`EXPLAIN QUERY PLAN ${select ?? ""}`).all(...parameters) as Array<{
        detail: string;
      }>
    )
      .map((row) => row.detail)
      .join("; ");
    expect(plan).toMatch(/SCAN td USING COVERING INDEX triage_decision_admitted_idx/u);
    expect(plan).not.toMatch(/SCAN p\b/u);
    expect(plan).not.toMatch(/TEMP B-TREE/u);
  });
});
