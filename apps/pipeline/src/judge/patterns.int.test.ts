import { describe, expect, it } from "vitest";

import { createAlertSink } from "../alerts/sink.js";
import { type AlertEvent } from "../alerts/types.js";
import { RECOVERY_CRON } from "../config.js";
import { runScheduled } from "../schedule/run-scheduled.js";
import { createAlertNetwork } from "../test/fake-alert-network.js";
import { createHarness, type Harness } from "../test/harness.js";
import { findPatterns, reportPatterns, type PatternSettings } from "./patterns.js";

const SETTINGS: PatternSettings = {
  MinVerdicts: 3,
  WindowDays: 14,
  ReviewOrigin: "https://review.example",
};

function setup() {
  const h = createHarness();
  const network = createAlertNetwork();
  h.Clock.Now = "2026-12-30T13:00:10.000Z";
  h.Deps.Patterns = SETTINGS;
  h.Deps.Alert = createAlertSink({
    Db: h.Database.Db,
    Fetch: network.fetchFn,
    Backoff: { MaxAttempts: 3, BaseMs: 1, Sleep: () => Promise.resolve() },
    Now: () => h.Clock.Now,
    Environment: "staging",
    Github: { Repo: "example/repo", Token: "fake-github-issue-writer" },
    Email: { ApiKey: "fake-resend-sender", From: "a@example.org", To: "ops@example.org" },
  });
  return { h, network };
}

let next = 0;

/** A verdict of the owner on publication `n`; an agent name makes it one on agent output. */
function verdict(
  h: Harness,
  n: number,
  options: {
    Step?: string;
    Tag?: string;
    Version?: string;
    Verdict?: string;
    At?: string;
    Withdrawn?: boolean;
    Target?: string;
  } = {},
): void {
  const step = options.Step ?? "triage";
  const raw = h.Database.Raw;
  const at = options.At ?? "2026-12-29T10:00:00.000Z";
  raw
    .prepare(
      `INSERT OR IGNORE INTO publication (id, title, completeness, created_at, updated_at)
       VALUES (?, 'SECRET-TITLE', 'complete', ?, ?)`,
    )
    .run(`pub_${n}`, at, at);
  const id = `rev_${(next += 1)}`;
  const target = options.Target ?? `${step}_${n}`;
  const verdictValue = options.Verdict ?? "incorrect";
  const tags = JSON.stringify(verdictValue === "correct" ? [] : [options.Tag ?? "wrong-signal"]);
  const shared = [verdictValue, tags, options.Version ?? "triage@3", at];
  const withdrawn = options.Withdrawn ? at : null;
  if (step === "triage" || step === "candidate") {
    raw
      .prepare(
        `INSERT INTO output_review (id, target_kind, target_id, publication_id, note, corrected,
           reviewer_opaque, withdrawn_at, verdict, tags_json, prompt_version, created_at)
         VALUES (?, ?, ?, ?, 'SECRET-NOTE', 'SECRET-CORRECTION', 'subject', ?, ?, ?, ?, ?)`,
      )
      .run(id, step, target, `pub_${n}`, withdrawn, ...shared);
    return;
  }
  raw.pragma("foreign_keys = OFF");
  raw
    .prepare(
      `INSERT INTO agent_output_review (id, agent_output_id, publication_id, agent, model,
         reviewer_opaque, withdrawn_at, verdict, tags_json, prompt_version, created_at)
       VALUES (?, ?, ?, ?, 'm', 'subject', ?, ?, ?, ?, ?)`,
    )
    .run(id, target, `pub_${n}`, step, withdrawn, ...shared);
}

describe("REQ-REV-015: error patterns in the owner's verdicts", () => {
  it("REQ-REV-015: AC1, AC2 two errors report nothing, three open one issue, a fourth adds nothing", async () => {
    const { h, network } = setup();
    verdict(h, 1);
    verdict(h, 2);
    await reportPatterns(h.Deps);
    expect(network.issuesCreated()).toHaveLength(0);
    verdict(h, 3);
    await reportPatterns(h.Deps);
    expect(network.issuesCreated()).toHaveLength(1);
    expect(network.emails()).toHaveLength(1);
    verdict(h, 4);
    for (const now of ["2026-12-30T13:00:20.000Z", "2027-01-05T13:00:10.000Z"]) {
      h.Clock.Now = now;
      await reportPatterns(h.Deps);
    }
    expect(network.issuesCreated()).toHaveLength(1);
    expect(network.comments()).toHaveLength(0);
    expect(network.emails()).toHaveLength(1);
  });

  it("REQ-REV-015: AC2 the same error on a new prompt version is reported again", async () => {
    const { h, network } = setup();
    for (const n of [1, 2, 3]) verdict(h, n);
    await reportPatterns(h.Deps);
    for (const n of [4, 5, 6]) verdict(h, n, { Version: "triage@4" });
    await reportPatterns(h.Deps);
    expect(network.issuesCreated()).toHaveLength(2);
  });

  it("REQ-REV-015: AC1 another tag, version, step, or agent is another pattern", async () => {
    const { h } = setup();
    verdict(h, 1);
    verdict(h, 2);
    verdict(h, 3, { Tag: "should-reject" });
    verdict(h, 4, { Version: "triage@4" });
    verdict(h, 5, { Step: "candidate" });
    for (const n of [1, 2]) verdict(h, n, { Step: "Competition", Tag: "too-generic" });
    verdict(h, 3, { Step: "MarketAnalysis", Tag: "too-generic" });
    expect(await findPatterns(h.Deps, SETTINGS)).toEqual([]);
    verdict(h, 6, { Step: "Competition", Tag: "too-generic" });
    expect(await findPatterns(h.Deps, SETTINGS)).toMatchObject([
      { Step: "Competition", Tag: "too-generic", Publications: ["pub_1", "pub_2", "pub_6"] },
    ]);
  });

  it("REQ-REV-015: AC1 counts publications, and only current, recent, incorrect verdicts", async () => {
    const { h } = setup();
    verdict(h, 1);
    verdict(h, 2);
    // One publication with several wrong outputs counts once.
    verdict(h, 2, { Target: "other_a" });
    verdict(h, 2, { Target: "other_b" });
    verdict(h, 3, { Withdrawn: true });
    verdict(h, 4, { At: "2026-12-16T12:59:59.000Z" });
    verdict(h, 5, { Verdict: "unsure" });
    // Replaced by a newer verdict on the same output.
    verdict(h, 6);
    verdict(h, 6, { Verdict: "correct" });
    // The live judge says the same, which counts for nothing.
    h.Database.Raw.prepare(
      `INSERT INTO output_judgement (id, day, position, target_kind, target_id, publication_id,
         status, verdict, tags_json, created_at)
       VALUES ('j', '2026-12-29', 0, 'triage', 'triage_4', 'pub_4', 'judged', 'incorrect',
         '["wrong-signal"]', '2026-12-29')`,
    ).run();
    expect(await findPatterns(h.Deps, SETTINGS)).toEqual([]);
    verdict(h, 7);
    expect(await findPatterns(h.Deps, SETTINGS)).toHaveLength(1);
  });

  it("REQ-REV-015: AC3, REQ-NFR-019: AC4 the issue has counts and links, and no review or publication text", async () => {
    const { h, network } = setup();
    for (let n = 1; n <= 7; n += 1) verdict(h, n);
    await reportPatterns(h.Deps);
    const sent = `${network.issuesCreated()[0]?.body ?? ""}${network.emails()[0]?.body ?? ""}`;
    expect(sent).toContain("[alert] quality-pattern in staging (triage wrong-signal triage@3)");
    expect(sent).toContain("on 7 publications in 14 days");
    expect(sent).toContain("https://review.example/p/pub_1");
    const issue = network.issuesCreated()[0]?.body ?? "";
    expect(issue.match(/review\.example/gu)).toHaveLength(5);
    expect(sent).not.toContain("SECRET");
  });

  it("REQ-REV-015: AC4 runs once a day, only where it is configured", async () => {
    const { h } = setup();
    const events: AlertEvent[] = [];
    h.Deps.Alert = (event) => {
      events.push(event);
      return Promise.resolve();
    };
    for (const n of [1, 2, 3]) verdict(h, n);
    for (const time of ["12:30", "13:00", "13:30", "22:00"]) {
      h.Clock.Now = `2026-12-30T${time}:05.000Z`;
      await reportPatterns(h.Deps);
    }
    expect(events).toHaveLength(1);
    h.Clock.Now = "2026-12-30T13:00:05.000Z";
    delete h.Deps.Patterns;
    await reportPatterns(h.Deps);
    expect(events).toHaveLength(1);
  });

  it("REQ-REV-015: AC4 a failure does not stop the recovery cron", async () => {
    const { h } = setup();
    const failed: unknown[] = [];
    h.Deps.Log = (event, fields) => {
      if (event === "cron.step_failed") failed.push(fields.step);
    };
    h.Database.Raw.exec("DROP TABLE agent_output_review");
    await expect(runScheduled(h.Deps, RECOVERY_CRON)).resolves.toBeNull();
    expect(failed).toEqual(["patterns"]);
  });
});
