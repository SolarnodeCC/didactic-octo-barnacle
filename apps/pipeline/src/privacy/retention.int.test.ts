import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  continueRetention,
  daysBefore,
  FOLD_MODEL_CALL_DAY_SQL,
  INVITATION_DELETES,
  monthsBefore,
  OLDEST_MODEL_CALL_SQL,
  RETENTION_DELETES,
} from "./retention.js";
import { createHarness, type Harness } from "../test/harness.js";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("REQ-TEST-003: unexpected network fetch"))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const NOW = "2026-12-15T02:00:00.000Z";
/** Past every period: 13 months back. */
const OLD = "2025-11-10T09:00:00.000Z";
/** Inside every period but the 30-day ones: 40 days back. */
const RECENT = "2026-11-05T09:00:00.000Z";
/** Inside every period. */
const FRESH = "2026-12-10T09:00:00.000Z";

const run = (h: Harness, sql: string, ...values: unknown[]) =>
  h.Database.Raw.prepare(sql).run(...values);
const count = (h: Harness, table: string): number =>
  Number((h.Database.Raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);

function modelCall(h: Harness, id: string, at: string, cost: number, outcome = "ok"): void {
  run(
    h,
    `INSERT INTO model_call (id, run_kind, run_id, step_name, agent, model, attempt, input_tokens,
       output_tokens, cost_amount, cost_currency, estimated, outcome, created_at)
     VALUES (?, 'pipeline', 'pr_1', 'market_analysis', 'MarketAnalysis', 'm', 1, 100, 20, ?, 'EUR', 0, ?, ?)`,
    id,
    cost,
    outcome,
    at,
  );
}

function seed(h: Harness): void {
  for (const [id, at] of [
    ["mc_old_1", OLD],
    ["mc_old_2", "2025-11-10T18:00:00.000Z"],
    ["mc_new", FRESH],
  ] as const) {
    modelCall(h, id, at, 0.5, id === "mc_old_2" ? "invalid-output" : "ok");
  }
  for (const [id, at] of [
    ["ir_old", OLD],
    ["ir_new", FRESH],
  ] as const) {
    run(
      h,
      `INSERT INTO ingestion_run (id, source, started_at, ended_at, counts_json, status)
       VALUES (?, 'openalex', ?, ?, '{}', 'succeeded')`,
      id,
      at,
      at,
    );
  }
  for (const [id, day] of [
    ["prun_old", OLD.slice(0, 10)],
    ["prun_new", FRESH.slice(0, 10)],
  ] as const) {
    run(
      h,
      `INSERT INTO processing_run (id, kind, day, status, started_at) VALUES (?, 'daily', ?, 'succeeded', ?)`,
      id,
      day,
      `${day}T03:00:00.000Z`,
    );
  }
  run(
    h,
    `INSERT INTO app_user (id, organization_id, email, name, role, terms_version, terms_accepted_at, created_at, updated_at)
     VALUES ('usr_1', 'org_default', 'a@example.com', 'A', 'admin', 't1', ?, ?, ?)`,
    OLD,
    OLD,
    OLD,
  );
  for (const [id, at] of [
    ["ses_old", "2026-05-01T09:00:00.000Z"],
    ["ses_new", RECENT],
  ] as const) {
    run(
      h,
      `INSERT INTO user_session (id, organization_id, token_hash, user_id, created_at, last_seen_at, expires_at)
       VALUES (?, 'org_default', ?, 'usr_1', ?, ?, ?)`,
      id,
      `hash_${id}`,
      at,
      at,
      at,
    );
    run(
      h,
      `INSERT INTO sign_in_link (id, organization_id, token_hash, user_id, expires_at, created_at)
       VALUES (?, 'org_default', ?, 'usr_1', ?, ?)`,
      `link_${id}`,
      `lhash_${id}`,
      at,
      at,
    );
    run(
      h,
      `INSERT INTO audit_event (id, organization_id, actor_id_opaque, action, created_at)
       VALUES (?, 'org_default', 'usr_1', 'sign-in', ?)`,
      `ae_${id}`,
      at,
    );
  }
  // Ended 40 days ago (deleted), ended 5 days ago (kept), pending and expired 40 days ago
  // (deleted), pending and still valid (kept).
  for (const [id, status, updated, expires] of [
    ["inv_accepted_old", "accepted", RECENT, RECENT],
    ["inv_revoked_new", "revoked", FRESH, FRESH],
    ["inv_expired", "pending", RECENT, RECENT],
    ["inv_pending", "pending", RECENT, "2026-12-20T00:00:00.000Z"],
  ] as const) {
    run(
      h,
      `INSERT INTO invitation (id, organization_id, email, role, token_hash, expires_at, status, created_at, updated_at)
       VALUES (?, 'org_default', ?, 'viewer', ?, ?, ?, ?, ?)`,
      id,
      `${id}@example.com`,
      `ihash_${id}`,
      expires,
      status,
      RECENT,
      updated,
    );
  }
  // A link of the expired invitation goes with it.
  run(
    h,
    `INSERT INTO sign_in_link (id, organization_id, token_hash, invitation_id, expires_at, created_at)
     VALUES ('link_inv', 'org_default', 'lhash_inv', 'inv_expired', ?, ?)`,
    RECENT,
    RECENT,
  );
  for (const [id, at] of [
    ["evt_old", RECENT],
    ["evt_new", FRESH],
  ] as const) {
    run(
      h,
      "INSERT INTO account_webhook_event (id, type, received_at) VALUES (?, 'email.bounced', ?)",
      id,
      at,
    );
  }
  run(
    h,
    "INSERT INTO publication (id, title, completeness, created_at, updated_at) VALUES ('pub_j', 'T', 'complete', ?, ?)",
    OLD,
    OLD,
  );
  for (const [id, at] of [
    ["old", OLD],
    ["new", FRESH],
  ] as const) {
    run(
      h,
      `INSERT INTO output_judgement (id, day, position, target_kind, target_id, publication_id, created_at)
       VALUES (?, ?, 0, 'triage', ?, 'pub_j', ?)`,
      `jdg_${id}`,
      at.slice(0, 10),
      `tri_${id}`,
      at,
    );
    run(
      h,
      `INSERT INTO review_case (day, publication_id, target_kind, target_id, source, position, created_at)
       VALUES (?, 'pub_j', 'triage', ?, 'random', 0, ?)`,
      at.slice(0, 10),
      `tri_${id}`,
      at,
    );
  }
}

function setup(): Harness {
  const h = createHarness({}, {});
  h.Clock.Now = NOW;
  seed(h);
  return h;
}

function report(h: Harness) {
  return h.Database.Raw.prepare(
    "SELECT day, status, counts_json, failures_json, ended_at FROM retention_run",
  ).all() as Array<{
    day: string;
    status: string;
    counts_json: string;
    failures_json: string;
    ended_at: string | null;
  }>;
}

describe("REQ-NFR-015: the retention job", () => {
  it("REQ-NFR-015 AC2: deletes each class past its period, keeps the rest, and reports counts", async () => {
    const h = setup();
    const counts = await continueRetention(h.Deps);

    expect(counts).toMatchObject({
      ModelCallDays: 1,
      ModelCalls: 2,
      IngestionRuns: 1,
      ProcessingRuns: 1,
      Sessions: 1,
      // The link of the expired invitation goes with the invitation.
      SignInLinks: 1,
      AuditEvents: 1,
      Invitations: 2,
      WebhookEvents: 1,
      Judgements: 1,
      ReviewCases: 1,
    });
    expect(
      h.Database.Raw.prepare("SELECT id FROM model_call")
        .all()
        .map((row) => Object.values(row)[0]),
    ).toEqual(["mc_new"]);
    expect(count(h, "ingestion_run")).toBe(1);
    expect(count(h, "processing_run")).toBe(1);
    expect(count(h, "user_session")).toBe(1);
    expect(count(h, "audit_event")).toBe(1);
    expect(count(h, "account_webhook_event")).toBe(1);
    expect(h.Database.Raw.prepare("SELECT id FROM output_judgement").all()).toEqual([
      { id: "jdg_new" },
    ]);
    expect(h.Database.Raw.prepare("SELECT target_id FROM review_case").all()).toEqual([
      { target_id: "tri_new" },
    ]);
    expect(h.Database.Raw.prepare("SELECT id FROM invitation ORDER BY id").all()).toEqual([
      { id: "inv_pending" },
      { id: "inv_revoked_new" },
    ]);
    expect(h.Database.Raw.prepare("SELECT id FROM sign_in_link").all()).toEqual([
      { id: "link_ses_new" },
    ]);

    const [row] = report(h);
    expect(row).toMatchObject({ day: "2026-12-15", status: "succeeded", ended_at: NOW });
    expect(JSON.parse(String(row?.failures_json))).toEqual([]);
    expect(JSON.parse(String(row?.counts_json))).toMatchObject({ ModelCalls: 2, Sessions: 1 });
    // The day's run has ended; a later cron of the same day does nothing.
    expect(await continueRetention(h.Deps)).toBeNull();
  });

  it("REQ-NFR-015 AC1, REQ-NFR-005: model calls past 12 months are kept as daily totals", async () => {
    const h = setup();
    await continueRetention(h.Deps);
    expect(h.Database.Raw.prepare("SELECT * FROM model_call_day").all()).toEqual([
      {
        day: "2025-11-10",
        run_kind: "pipeline",
        step_name: "market_analysis",
        agent: "MarketAnalysis",
        model: "m",
        call_kind: "model",
        cost_currency: "EUR",
        calls: 2,
        invalid_outputs: 1,
        tokens_in: 200,
        tokens_out: 40,
        cost_amount: 1,
        estimated_cost: 0,
      },
    ]);
  });

  it("REQ-NFR-015 AC2, REQ-NFR-008: a run continues in bounded batches until nothing is left", async () => {
    const h = setup();
    expect(await continueRetention(h.Deps, 1)).toMatchObject({ Invitations: 1 });
    expect(report(h)[0]?.status).toBe("running");
    h.Clock.Now = "2026-12-15T02:30:00.000Z";
    expect(await continueRetention(h.Deps, 1)).toMatchObject({ Invitations: 2 });
    h.Clock.Now = "2026-12-15T03:00:00.000Z";
    await continueRetention(h.Deps, 1);
    expect(report(h)[0]).toMatchObject({
      status: "succeeded",
      ended_at: "2026-12-15T03:00:00.000Z",
    });
  });

  it("REQ-NFR-015 AC2, REQ-NFR-019: a class that fails is named in the report and raises an alert", async () => {
    const h = setup();
    h.Database.Raw.exec("DROP TABLE account_webhook_event");
    const alerts: unknown[] = [];
    await continueRetention({
      ...h.Deps,
      Alert: (event) => {
        alerts.push(event);
        return Promise.resolve();
      },
    });
    const [row] = report(h);
    expect(row?.status).toBe("failed");
    expect(JSON.parse(String(row?.failures_json))).toEqual([
      { Class: "WebhookEvents", Reason: expect.any(String) },
    ]);
    expect(alerts).toEqual([expect.objectContaining({ Type: "failed-run", Source: "retention" })]);
    // The other classes still ran.
    expect(count(h, "audit_event")).toBe(1);
  });

  it("REQ-NFR-015: the periods count calendar months and days back from the run", () => {
    expect(monthsBefore(NOW, 12)).toBe("2025-12-15");
    expect(monthsBefore(NOW, 6)).toBe("2026-06-15");
    expect(daysBefore(NOW, 30)).toBe("2026-11-15");
  });

  it("REQ-NFR-015: every retention read and delete finds its rows by index", () => {
    const h = createHarness({}, {});
    const statements = [
      OLDEST_MODEL_CALL_SQL,
      FOLD_MODEL_CALL_DAY_SQL,
      ...RETENTION_DELETES.map((item) => item.Sql),
      ...INVITATION_DELETES,
    ];
    for (const sql of statements) {
      const steps = h.Database.Raw.prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...(sql.match(/\?/gu) ?? []).map(() => "2026-01-01"))
        .map((step) => String(Object.values(step).at(-1)));
      expect(
        steps.filter((step) => step.startsWith("SCAN ") && !step.includes(" USING ")),
        sql,
      ).toEqual([]);
    }
  });
});
