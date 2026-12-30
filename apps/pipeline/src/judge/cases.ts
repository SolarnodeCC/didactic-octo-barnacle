import { customerQuoteOverlaps } from "@roi/models";

import { type PipelineDeps } from "../queue/deps.js";
import { type SqlDatabase } from "../store/sql.js";
import { agentName, judgeWindow, seededOrder } from "./sample.js";
import { targetKey, targetStep, type JudgeTarget } from "./types.js";

/** Why a case was picked; also the order in which suspect cases are taken (ADR 0209). */
export type CaseSource = "user" | "judge" | "check" | "random";

/** How long a user's signal can still become a case. */
const USER_SIGNAL_DAYS = 14;
const LOW_CONFIDENCE = 0.5;

type TargetRow = {
  kind: JudgeTarget["Kind"];
  id: string;
  publication_id: string;
  agent: string | null;
};

function toTarget(row: TargetRow): JudgeTarget {
  return {
    Kind: row.kind,
    Id: row.id,
    PublicationId: row.publication_id,
    Agent: agentName(row.agent),
  };
}

/**
 * Candidates whose opportunity a user disputed or rejected, or an admin hid. Only the newest
 * review or decision of an organization counts. The case says that there was a signal, never who
 * gave it or what they wrote.
 */
async function userSignals(db: SqlDatabase, now: string): Promise<JudgeTarget[]> {
  const since = new Date(Date.parse(now) - USER_SIGNAL_DAYS * 86_400_000).toISOString();
  const { results } = await db
    .prepare(
      `WITH signalled(opportunity_id) AS (
         SELECT r.opportunity_id FROM score_review r
         WHERE r.state = 'disputed' AND r.created_at >= ? AND NOT EXISTS (
           SELECT 1 FROM score_review n WHERE n.organization_id = r.organization_id
             AND n.score_id = r.score_id AND n.created_at > r.created_at)
         UNION
         SELECT d.opportunity_id FROM opportunity_decision d
         WHERE d.status = 'rejected' AND d.created_at >= ? AND NOT EXISTS (
           SELECT 1 FROM opportunity_decision n WHERE n.organization_id = d.organization_id
             AND n.opportunity_id = d.opportunity_id AND n.created_at > d.created_at)
         UNION
         SELECT o.id FROM opportunity o
         WHERE o.pipeline_status = 'hidden' AND o.hidden_reason IS NULL AND o.updated_at >= ?
       )
       SELECT 'candidate' AS kind, c.id, c.publication_id, NULL AS agent
       FROM signalled s JOIN opportunity o ON o.id = s.opportunity_id
       JOIN candidate c ON c.id = o.candidate_id`,
    )
    .bind(since, since, since)
    .all<TargetRow>();
  return results.map(toTarget);
}

/** Outputs of the day that a plain check finds suspect, whether or not they were judged. */
async function checkSignals(db: SqlDatabase, day: string): Promise<JudgeTarget[]> {
  const window = judgeWindow(day);
  const candidates = await db
    .prepare(
      `SELECT 'candidate' AS kind, c.id, c.publication_id, NULL AS agent, c.customer,
         c.customer_quote, e.confidence
       FROM extraction_result e JOIN candidate c ON c.extraction_result_id = e.id
       WHERE e.created_at >= ? AND e.created_at < ?`,
    )
    .bind(...window)
    .all<TargetRow & { customer: string; customer_quote: string; confidence: number }>();
  const outputs = await db
    .prepare(
      `SELECT 'agent-output' AS kind, a.id, c.publication_id, a.agent
       FROM agent_output a JOIN candidate c ON c.id = a.candidate_id
       WHERE a.created_at >= ? AND a.created_at < ? AND NOT EXISTS (
           SELECT 1 FROM agent_output b
           WHERE b.candidate_id = a.candidate_id AND b.agent = a.agent
             AND (b.created_at, b.id) > (a.created_at, a.id))
         AND (COALESCE(json_array_length(a.envelope_json, '$.Repairs'), 0) > 0
           OR json_extract(a.output_json, '$.Confidence') < ?)`,
    )
    .bind(...window, LOW_CONFIDENCE)
    .all<TargetRow>();
  return [
    ...candidates.results.filter(
      (row) =>
        row.confidence < LOW_CONFIDENCE || !customerQuoteOverlaps(row.customer, row.customer_quote),
    ),
    ...outputs.results,
  ].map(toTarget);
}

/** Takes one of each step in turn, so one step cannot fill the queue. */
function acrossSteps(targets: readonly JudgeTarget[]): JudgeTarget[] {
  const byStep = new Map<string, JudgeTarget[]>();
  for (const target of targets) {
    const step = targetStep(target);
    byStep.set(step, [...(byStep.get(step) ?? []), target]);
  }
  const lists = [...byStep.values()];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_, i) =>
    lists.flatMap((list) => list.slice(i, i + 1)),
  ).flat();
}

/** False for a hidden output, one that has a verdict, and one that was a case before. */
async function isOpen(db: SqlDatabase, target: JudgeTarget): Promise<boolean> {
  const row = await db
    .prepare(
      `WITH t(kind, id, publication_id) AS (VALUES (?, ?, ?))
       SELECT
         EXISTS (SELECT 1 FROM review_case r WHERE r.target_kind = t.kind AND r.target_id = t.id)
         OR EXISTS (SELECT 1 FROM output_review r
           WHERE r.target_kind = t.kind AND r.target_id = t.id AND r.withdrawn_at IS NULL)
         OR EXISTS (SELECT 1 FROM agent_output_review r
           WHERE t.kind = 'agent-output' AND r.agent_output_id = t.id AND r.withdrawn_at IS NULL)
         OR EXISTS (SELECT 1 FROM publication p WHERE p.id = t.publication_id AND p.retracted = 1)
         OR EXISTS (SELECT 1 FROM candidate c WHERE c.hidden_reason IS NOT NULL AND c.id = CASE t.kind
           WHEN 'candidate' THEN t.id
           WHEN 'agent-output' THEN (SELECT a.candidate_id FROM agent_output a WHERE a.id = t.id) END)
         AS closed
       FROM t`,
    )
    .bind(target.Kind, target.Id, target.PublicationId)
    .first<{ closed: number }>();
  return row?.closed === 0;
}

/**
 * Picks the day's review cases (REQ-REV-014): one random judged output, then suspect outputs, from
 * a user's signal, the judge, and the checks, in that order. The random one is drawn first and
 * whatever its judgement says, because the agreement between owner and judge is measured on it.
 * With fewer suspects there are fewer cases: random ones added afterwards would leave out the
 * suspects and flatter the judge.
 */
export async function createCases(
  deps: Pick<PipelineDeps, "Db" | "Now">,
  day: string,
  size: number,
): Promise<{ Target: JudgeTarget; Source: CaseSource }[]> {
  const { results } = await deps.Db.prepare(
    `SELECT target_kind AS kind, target_id AS id, publication_id, agent, verdict
     FROM output_judgement WHERE day = ? AND status = 'judged'`,
  )
    .bind(day)
    .all<TargetRow & { verdict: string }>();
  const mix = (seed: string, targets: JudgeTarget[]) =>
    seededOrder(targets, `${day}:${seed}`, targetKey);

  const picked: { Target: JudgeTarget; Source: CaseSource }[] = [];
  const publications = new Set<string>();
  const take = async (source: CaseSource, targets: JudgeTarget[], limit: number) => {
    for (const target of targets) {
      if (picked.length >= limit) return;
      if (!publications.has(target.PublicationId) && (await isOpen(deps.Db, target))) {
        publications.add(target.PublicationId);
        picked.push({ Target: target, Source: source });
      }
    }
  };
  await take("random", mix("random", results.map(toTarget)), Math.min(1, size));
  await take("user", mix("user", await userSignals(deps.Db, deps.Now())), size);
  await take(
    "judge",
    acrossSteps(mix("judge", results.filter((row) => row.verdict === "incorrect").map(toTarget))),
    size,
  );
  await take("check", acrossSteps(mix("check", await checkSignals(deps.Db, day))), size);

  // In a random order, so the place in the queue does not tell why a case is there.
  const cases = seededOrder(picked, `${day}:position`, (item) => targetKey(item.Target));
  if (cases.length > 0) {
    await deps.Db.batch(
      cases.map(({ Target: target, Source: source }, position) =>
        deps.Db.prepare(
          `INSERT OR IGNORE INTO review_case (day, publication_id, target_kind, target_id, agent,
             source, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          day,
          target.PublicationId,
          target.Kind,
          target.Id,
          target.Agent,
          source,
          position,
          deps.Now(),
        ),
      ),
    );
  }
  return cases;
}
