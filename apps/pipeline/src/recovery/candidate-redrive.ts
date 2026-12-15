import { isPaused } from "./breaker.js";
import { addRunCounts, addRunFailures } from "./redrive-repo.js";
import { type RedriveCounts, type RedriveOutcome } from "./redrive.js";
import { type PipelineDeps } from "../queue/deps.js";
import { dailyRunId } from "../store/processing-run-repo.js";

type CandidateRow = {
  id: string;
  item_id: string;
  step: string;
  failure_class: "transient" | "content";
  count: number;
  last_attempt_at: string | null;
  last_failed_at: string;
  last_model: string | null;
  last_prompt_version: string | null;
  publication_id: string;
  pipeline_run_id: string | null;
  /** 1 when the step completed on a later re-drive; its row still counts the re-drives. */
  step_complete: number;
};

/**
 * The daily re-drive of failed candidate runs (REQ-AGENT-016, REQ-PROC-010, ADR 0063, ADR 0136),
 * run by the admission cron after the publication steps. A candidate whose pipeline stopped at
 * a failed step is started again as a new Workflow instance of the same pipeline run,
 * `<run>-r<n>`. The pipeline skips the steps it already completed, so a re-drive repeats no
 * completed model call and never stores a second output (AC1).
 *
 * The limits are those of the publication steps: a transient failure at most once a day, up to
 * `recovery.max_redrives` times; a content failure once, the day after it failed, and again
 * only after its step's model or prompt version changed; at most `recovery.max_redrives_per_day`
 * items a day, shared with the other re-drives. A candidate is one item: its failed steps are
 * re-driven together, and its count is the highest of theirs. When the re-drives are used up the
 * candidate is `failed-final`, stays incomplete and unscored, and is listed in the run report
 * (AC3). Nothing is re-driven while a failed step is paused or the day's budget is spent, so a
 * budget-deferred run waits for a later day without using up a re-drive (AC2).
 */
export async function redriveCandidates(deps: PipelineDeps, day: string): Promise<RedriveOutcome> {
  const recovery = deps.Recovery;
  const candidate = deps.Candidate;
  if (!recovery || !candidate) {
    return { Outcome: "not-configured" };
  }
  const usage = deps.Triage?.Call.Usage;
  if (usage && !(await usage.budgetAllows(day))) {
    return { Outcome: "budget-stopped" };
  }

  const now = deps.Now();
  const counts: RedriveCounts = {
    Redriven: 0,
    FailedFinal: 0,
    WaitingForChange: 0,
    OverDailyCap: 0,
  };
  const failures: Array<{ PublicationId: string; Reason: string }> = [];
  const done = await deps.Db.prepare(
    "SELECT COUNT(*) AS n FROM redrive WHERE substr(last_attempt_at, 1, 10) = ?",
  )
    .bind(day)
    .first<{ n: number }>();
  let room = Math.max(0, recovery.MaxRedrivesPerDay - (done?.n ?? 0));

  const { results } = await deps.Db.prepare(
    `SELECT r.id, r.item_id, r.step, r.failure_class, r.count, r.last_attempt_at,
            r.last_failed_at, r.last_model, r.last_prompt_version, c.publication_id,
            pr.id AS pipeline_run_id,
            EXISTS (
              SELECT 1 FROM pipeline_step ps
              WHERE ps.pipeline_run_id = pr.id AND ps.step_name = r.step AND ps.status = 'complete'
            ) AS step_complete
     FROM redrive r
     JOIN candidate c ON c.id = r.item_id
     JOIN publication p ON p.id = c.publication_id
     -- The latest run: an admin rerun is a new run of the same candidate (ADR 0166).
     LEFT JOIN pipeline_run pr ON pr.id = (
       SELECT id FROM pipeline_run WHERE candidate_id = c.id ORDER BY started_at DESC, id DESC LIMIT 1
     )
     WHERE r.item_kind = 'candidate' AND r.final = 0
       -- A scored or hidden candidate is done; a retracted one goes no further (REQ-DATA-008).
       AND NOT EXISTS (
         SELECT 1 FROM opportunity o
         WHERE o.candidate_id = c.id AND o.pipeline_status IN ('complete', 'hidden')
       )
       -- Scoring ran: an unscored opportunity is incomplete by design (REQ-SCORE-005).
       AND NOT EXISTS (
         SELECT 1 FROM pipeline_step ps
         WHERE ps.pipeline_run_id = pr.id AND ps.step_name = 'scoring' AND ps.status = 'complete'
       )
       AND c.hidden_reason IS NULL AND p.retracted = 0
     ORDER BY r.last_failed_at, r.id`,
  ).all<CandidateRow>();

  const byCandidate = new Map<string, CandidateRow[]>();
  for (const row of results) {
    byCandidate.set(row.item_id, [...(byCandidate.get(row.item_id) ?? []), row]);
  }

  for (const [candidateId, rows] of byCandidate) {
    const first = rows[0]!;
    // A candidate's re-drives are counted together: every row carries the same count.
    const count = Math.max(...rows.map((row) => row.count));
    // The steps still failing decide the class; a step that completed since is done.
    const failing = rows.filter((row) => row.step_complete === 0);
    const step = (failing[0] ?? first).step;
    if (rows.some((row) => row.last_attempt_at?.slice(0, 10) === day)) {
      continue; // At most once a day.
    }
    if (first.pipeline_run_id === null) {
      continue; // Nothing to resume; `candidate.run` starts it.
    }
    if (count >= recovery.MaxRedrives) {
      await deps.Db.batch(
        rows.map((row) =>
          deps.Db.prepare("UPDATE redrive SET final = 1, updated_at = ? WHERE id = ?").bind(
            now,
            row.id,
          ),
        ),
      );
      counts.FailedFinal += 1;
      failures.push({
        PublicationId: first.publication_id,
        Reason: `candidate ${candidateId} failed-final at ${step} after ${count} re-drives (${(failing[0] ?? first).failure_class})`,
      });
      continue;
    }
    if (await anyPaused(deps, failing)) {
      continue;
    }
    const content = failing.filter((row) => row.failure_class === "content");
    if (content.length > 0) {
      const nextDay = content.every((row) => row.last_failed_at.slice(0, 10) < day);
      const changed = content.every((row) => versionChanged(candidate.Versions, row));
      if (!nextDay || (count >= 1 && !changed)) {
        counts.WaitingForChange += count >= 1 && !changed ? 1 : 0;
        continue;
      }
    }
    if (room <= 0) {
      counts.OverDailyCap += 1;
      continue;
    }
    room -= 1;
    const instance = `${first.pipeline_run_id}-r${count + 1}`;
    await deps.Db.batch([
      ...rows.map((row) =>
        deps.Db.prepare(
          "UPDATE redrive SET count = ?, last_attempt_at = ?, updated_at = ? WHERE id = ?",
        ).bind(count + 1, now, now, row.id),
      ),
      deps.Db.prepare(
        "UPDATE pipeline_run SET status = 'running', ended_at = NULL WHERE id = ? AND status <> 'complete'",
      ).bind(first.pipeline_run_id),
    ]);
    await candidate.Workflow.create({
      id: instance,
      params: { PipelineRunId: first.pipeline_run_id },
    });
    counts.Redriven += 1;
  }

  const runId = await dailyRunId(deps.Db, day, now, deps.NewId);
  await addRunCounts(
    deps.Db,
    runId,
    Object.fromEntries(Object.entries(counts).map(([key, value]) => [`Candidate${key}`, value])),
  );
  await addRunFailures(deps.Db, runId, failures);
  deps.Log?.("redrive.candidate.done", { day, ...counts });
  return { Outcome: "redriven", Counts: counts };
}

async function anyPaused(deps: PipelineDeps, rows: CandidateRow[]): Promise<boolean> {
  for (const row of rows) {
    if (await isPaused(deps.Db, row.step)) {
      return true;
    }
  }
  return false;
}

/** True when the step's model or prompt is not the one the content failure ran with. */
function versionChanged(
  versions: NonNullable<PipelineDeps["Candidate"]>["Versions"],
  row: CandidateRow,
): boolean {
  const current = versions?.[row.step];
  if (!current) {
    return false;
  }
  return (
    row.last_model !== current.Model ||
    row.last_prompt_version === null ||
    !current.PromptVersions.includes(row.last_prompt_version)
  );
}
