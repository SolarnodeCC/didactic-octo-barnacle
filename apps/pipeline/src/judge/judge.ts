import { callModel } from "@roi/models";

import { type PipelineDeps } from "../queue/deps.js";
import { createCases } from "./cases.js";
import { loadMaterial } from "./material.js";
import {
  JUDGE_RUBRIC_VERSION,
  buildJudgePrompt,
  judgeContract,
  type JudgeGroup,
} from "./rubric.js";
import { JUDGE_FROM, agentName, drawSample } from "./sample.js";
import { type JudgeSettings, type JudgeTarget } from "./types.js";
import { JUDGE_STEP, judgeRunId } from "./usage.js";

/** From this UTC time the day's cases are made with what was judged so far. */
export const CASES_BY = "22:00";

type PendingRow = {
  row_id: string;
  target_kind: JudgeTarget["Kind"];
  target_id: string;
  publication_id: string;
  agent: string | null;
};

/** Stores the day's sample once; a later trigger continues with the stored rows. */
async function ensureSample(
  deps: PipelineDeps,
  settings: JudgeSettings,
  day: string,
): Promise<number> {
  const stored = async () =>
    (
      await deps.Db.prepare("SELECT COUNT(*) AS n FROM output_judgement WHERE day = ?")
        .bind(day)
        .first<{ n: number }>()
    )?.n ?? 0;
  const existing = await stored();
  if (existing > 0) return existing;
  const sample = await drawSample(deps.Db, day, settings);
  if (sample.length === 0) return 0;
  await deps.Db.batch(
    sample.map((target, position) =>
      deps.Db.prepare(
        `INSERT OR IGNORE INTO output_judgement (id, day, position, target_kind, target_id,
           publication_id, agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        `jdg_${deps.NewId()}`,
        day,
        position,
        target.Kind,
        target.Id,
        target.PublicationId,
        target.Agent,
        deps.Now(),
      ),
    ),
  );
  return stored();
}

type JudgeOutcome = "judged" | "failed" | "budget-exhausted" | "provider-error";

/** Judges one sampled output. A provider error leaves the row pending for the next trigger. */
async function judgeOne(
  deps: PipelineDeps,
  settings: JudgeSettings,
  day: string,
  row: PendingRow,
): Promise<JudgeOutcome> {
  const target: JudgeTarget = {
    Kind: row.target_kind,
    Id: row.target_id,
    PublicationId: row.publication_id,
    Agent: agentName(row.agent),
  };
  const fail = async (reason: string): Promise<JudgeOutcome> => {
    await deps.Db.prepare(
      "UPDATE output_judgement SET status = 'failed', judged_at = ? WHERE id = ?",
    )
      .bind(deps.Now(), row.row_id)
      .run();
    deps.Log?.("judge.failed", { day, kind: target.Kind, targetId: target.Id, reason });
    return "failed";
  };
  let material;
  try {
    material = await loadMaterial(deps, target, settings.FullTextMaxChars);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "unknown error");
  }
  if (material === null) return fail("no longer visible");

  const group: JudgeGroup =
    target.Kind === "agent-output" ? (target.Agent ?? "candidate") : target.Kind;
  const result = await callModel(settings.Call, {
    // `processing`, and no agent or candidate, so the call is in the total cost and in neither
    // the measured cost of a candidate run nor the cost per opportunity.
    RunKind: "processing",
    RunId: judgeRunId(day),
    StepName: JUDGE_STEP,
    Agent: null,
    PublicationId: target.PublicationId,
    CandidateId: null,
    Config: settings.Model,
    Prompt: buildJudgePrompt(group, material),
    Contract: judgeContract(group),
  });
  if (!result.Ok) {
    return result.Reason === "invalid-output" ? fail("invalid-output") : result.Reason;
  }
  await deps.Db.prepare(
    `UPDATE output_judgement SET status = 'judged', verdict = ?, tags_json = ?, reason = ?,
       model = ?, rubric_version = ?, judged_at = ? WHERE id = ?`,
  )
    .bind(
      result.Output.Verdict,
      JSON.stringify(result.Output.Verdict === "correct" ? [] : [...new Set(result.Output.Tags)]),
      result.Output.Reason,
      result.Model,
      JUDGE_RUBRIC_VERSION,
      deps.Now(),
      row.row_id,
    )
    .run();
  return "judged";
}

/**
 * Continues the day's judging on a recovery trigger from 13:00 UTC (REQ-REV-013, ADR 0209): it
 * stores the sample, judges the next few outputs, and makes the day's review cases once the
 * sample is done, the budget is used, or it is 22:00. It changes nothing the pipeline reads.
 */
export async function continueJudge(deps: PipelineDeps): Promise<void> {
  const settings = deps.Judge;
  const now = deps.Now();
  const time = now.slice(11, 16);
  if (!settings || time < JUDGE_FROM) return;
  const day = now.slice(0, 10);
  const made = await deps.Db.prepare("SELECT 1 AS made FROM review_case WHERE day = ? LIMIT 1")
    .bind(day)
    .first();
  if (made !== null) return;

  const sampled = await ensureSample(deps, settings, day);
  const pending = (
    await deps.Db.prepare(
      `SELECT id AS row_id, target_kind, target_id, publication_id, agent FROM output_judgement
       WHERE day = ? AND status = 'pending' ORDER BY position LIMIT ?`,
    )
      .bind(day, settings.CallsPerTrigger + 1)
      .all<PendingRow>()
  ).results;
  let stopped: JudgeOutcome | null = null;
  let judged = 0;
  for (const row of pending.slice(0, settings.CallsPerTrigger)) {
    const outcome = await judgeOne(deps, settings, day, row);
    if (outcome === "budget-exhausted" || outcome === "provider-error") {
      stopped = outcome;
      break;
    }
    if (outcome === "judged") judged += 1;
  }
  if (sampled > 0) deps.Log?.("judge.batch", { day, sampled, judged, stopped });

  const done = sampled > 0 && stopped === null && pending.length <= settings.CallsPerTrigger;
  if (done || stopped === "budget-exhausted" || time >= CASES_BY) {
    const cases = await createCases(deps, day, settings.DailyCases);
    deps.Log?.("judge.cases", { day, cases: cases.length });
  }
}
