import { STEP_AGENTS, type AgentName } from "@roi/models";

import { type SqlDatabase } from "../store/sql.js";
import { type JudgeSettings, type JudgeTarget } from "./types.js";

/** The UTC hour the day's sample is drawn, after the 11:00 admission and its candidate runs. */
export const JUDGE_FROM = "13:00";

/**
 * The outputs of a judge day are those written in the 24 hours before its 13:00, so the
 * extractions and candidate runs of the 11:00 admission are judged the same day and every output
 * belongs to one day.
 */
export function judgeWindow(day: string): [string, string] {
  const end = `${day}T${JUDGE_FROM}:00.000Z`;
  return [new Date(Date.parse(end) - 86_400_000).toISOString(), end];
}

/** 32-bit FNV-1a. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    value = Math.imul(value ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }
  // A last mix, because FNV leaves IDs that differ only at the end close together.
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b) >>> 0;
  return (value ^ (value >>> 16)) >>> 0;
}

/** The items in a random order that is the same for the same seed. */
export function seededOrder<T>(items: readonly T[], seed: string, id: (item: T) => string): T[] {
  return items
    .map((item) => ({ item, key: id(item), rank: hash(`${seed}:${id(item)}`) }))
    .sort((a, b) => a.rank - b.rank || (a.key < b.key ? -1 : 1))
    .map((entry) => entry.item);
}

export function agentName(value: string | null): AgentName | null {
  return Object.values(STEP_AGENTS).find((name) => name === value) ?? null;
}

/** `a` is the newest output of its agent for its candidate; a rerun adds a newer one. */
export const NEWEST_OUTPUT = `NOT EXISTS (
  SELECT 1 FROM agent_output b
  WHERE b.candidate_id = a.candidate_id AND b.agent = a.agent
    AND (b.created_at, b.id) > (a.created_at, a.id))`;

type Row = { id: string; publication_id: string };

/**
 * The day's sample (REQ-REV-013 AC1): model triage decisions, visible candidates, and every agent
 * output of a few complete candidate runs. Retracted publications and hidden candidates are left
 * out. The same stored data and day always give the same sample.
 */
export async function drawSample(
  db: SqlDatabase,
  day: string,
  sizes: Pick<JudgeSettings, "SampleTriage" | "SampleCandidates" | "SampleRuns">,
): Promise<JudgeTarget[]> {
  const window = judgeWindow(day);
  const rows = async (sql: string): Promise<Row[]> =>
    (
      await db
        .prepare(sql)
        .bind(...window)
        .all<Row>()
    ).results;
  const [triage, candidates, runs] = [
    await rows(
      `SELECT t.id, t.publication_id FROM triage_decision t
       JOIN publication p ON p.id = t.publication_id
       WHERE t.created_at >= ? AND t.created_at < ? AND t.model IS NOT NULL
         AND t.signal_named_party IS NOT NULL AND p.retracted = 0`,
    ),
    await rows(
      `SELECT c.id, c.publication_id FROM extraction_result e
       JOIN candidate c ON c.extraction_result_id = e.id
       JOIN publication p ON p.id = c.publication_id
       WHERE e.created_at >= ? AND e.created_at < ? AND c.hidden_reason IS NULL
         AND p.retracted = 0`,
    ),
    await rows(
      `SELECT DISTINCT c.id, c.publication_id FROM pipeline_run r
       JOIN candidate c ON c.id = r.candidate_id
       JOIN publication p ON p.id = c.publication_id
       WHERE r.status = 'complete' AND r.ended_at >= ? AND r.ended_at < ?
         AND c.hidden_reason IS NULL AND p.retracted = 0`,
    ),
  ];
  const pick = (list: Row[], size: number, seed: string) =>
    seededOrder(list, `${day}:${seed}`, (row) => row.id).slice(0, size);

  const targets: JudgeTarget[] = [
    ...pick(triage, sizes.SampleTriage, "triage").map((row): JudgeTarget => ({
      Kind: "triage",
      Id: row.id,
      PublicationId: row.publication_id,
      Agent: null,
    })),
    ...pick(candidates, sizes.SampleCandidates, "candidate").map((row): JudgeTarget => ({
      Kind: "candidate",
      Id: row.id,
      PublicationId: row.publication_id,
      Agent: null,
    })),
  ];
  for (const candidate of pick(runs, sizes.SampleRuns, "run")) {
    const { results } = await db
      .prepare(
        `SELECT a.id, a.agent FROM agent_output a WHERE a.candidate_id = ? AND ${NEWEST_OUTPUT}`,
      )
      .bind(candidate.id)
      .all<{ id: string; agent: string }>();
    for (const row of results) {
      const agent = agentName(row.agent);
      if (agent !== null) {
        targets.push({
          Kind: "agent-output",
          Id: row.id,
          PublicationId: candidate.publication_id,
          Agent: agent,
        });
      }
    }
  }
  // Mixed, so a day that stops on its budget still judged some of every step.
  return seededOrder(targets, `${day}:order`, (target) => target.Id);
}
