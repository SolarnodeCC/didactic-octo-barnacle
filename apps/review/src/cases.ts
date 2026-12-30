import {
  ReviewTagsSchema,
  agreementRate,
  parseJsonWith,
  type AgentName,
  type ReviewCase,
  type ReviewCaseSource,
  type ReviewCasesResponse,
  type ReviewJudgeAgreementRow,
  type ReviewTargetKind,
  type ReviewVerdict,
} from "@roi/models";

import { CURRENT_AGENT_REVIEW, NEWEST_OUTPUT } from "./agent-outputs.js";
import { type SqlDatabase } from "./sql.js";
import { CURRENT_REVIEW } from "./store.js";
import { VISIBLE_CANDIDATE } from "./visible.js";

/**
 * The daily review cases (REQ-REV-014, ADR 0209). The pipeline picks them; this file only reads
 * them. Why a case was picked and what the judge said are left out of the response until the
 * owner has given a verdict, so they cannot steer it.
 */

const RECENT_DAY_COUNT = 14;

/** The current verdict of every target, whatever its table. */
const CURRENT_VERDICTS = `${CURRENT_REVIEW}, ${CURRENT_AGENT_REVIEW},
  current_verdict AS (
    SELECT target_kind, target_id, verdict FROM current_review
    UNION ALL
    SELECT 'agent-output', agent_output_id, verdict FROM current_agent_review
  )`;

type CaseRow = {
  PublicationId: string;
  Title: string;
  TargetKind: ReviewTargetKind;
  TargetId: string;
  Agent: AgentName | null;
  Source: ReviewCaseSource;
  Reviewed: number;
  JudgeVerdict: ReviewVerdict | null;
  JudgeTags: string | null;
  JudgeReason: string | null;
};

/**
 * The cases of a day, or of the newest day with cases (REQ-REV-014 AC3, AC4). A case is left
 * out when its candidate was hidden or a rerun replaced its output, because the detail no longer
 * shows it.
 */
export async function getCases(
  db: SqlDatabase,
  requestedDay: string | undefined,
): Promise<ReviewCasesResponse> {
  const days = (
    await db
      .prepare("SELECT DISTINCT day FROM review_case ORDER BY day DESC LIMIT ?")
      .bind(RECENT_DAY_COUNT)
      .all<{ day: string }>()
  ).results.map((row) => row.day);
  const day = requestedDay ?? days[0] ?? null;
  if (day === null) {
    return { Day: null, Items: [], Done: 0, Days: [] };
  }
  const { results } = await db
    .prepare(
      `WITH ${CURRENT_VERDICTS}
       SELECT k.publication_id AS PublicationId, p.title AS Title, k.target_kind AS TargetKind,
         k.target_id AS TargetId, k.agent AS Agent, k.source AS Source,
         EXISTS (SELECT 1 FROM current_verdict v
           WHERE v.target_kind = k.target_kind AND v.target_id = k.target_id) AS Reviewed,
         j.verdict AS JudgeVerdict, j.tags_json AS JudgeTags, j.reason AS JudgeReason
       FROM review_case k
       JOIN publication p ON p.id = k.publication_id
       LEFT JOIN output_judgement j ON j.target_kind = k.target_kind
         AND j.target_id = k.target_id AND j.status = 'judged'
       WHERE k.day = ? AND (k.target_kind = 'triage' OR EXISTS (
         SELECT 1 FROM candidate c WHERE ${VISIBLE_CANDIDATE} AND c.id = CASE k.target_kind
           WHEN 'candidate' THEN k.target_id
           ELSE (SELECT a.candidate_id FROM agent_output a
             WHERE a.id = k.target_id AND ${NEWEST_OUTPUT}) END))
       ORDER BY k.position`,
    )
    .bind(day)
    .all<CaseRow>();
  const items = results.map((row): ReviewCase => ({
    PublicationId: row.PublicationId,
    Title: row.Title,
    TargetKind: row.TargetKind,
    TargetId: row.TargetId,
    Agent: row.Agent,
    Revealed:
      row.Reviewed === 1
        ? {
            Source: row.Source,
            Judge:
              row.JudgeVerdict === null
                ? null
                : {
                    Verdict: row.JudgeVerdict,
                    Tags: parseJsonWith(
                      ReviewTagsSchema,
                      row.JudgeTags ?? "[]",
                      "output_judgement.tags_json",
                    ),
                    Reason: row.JudgeReason,
                  },
          }
        : null,
  }));
  return {
    Day: day,
    Items: items,
    Done: items.filter((item) => item.Revealed !== null).length,
    Days: days.includes(day) ? days : [day, ...days],
  };
}

/**
 * How often the owner and the judge agree, per step, on random and on suspect cases apart
 * (REQ-REV-014 AC5). Only the random cases say how good the judge is: the suspect ones are mostly
 * those it called incorrect. Unsure verdicts of either side are left out.
 */
export async function judgeAgreement(db: SqlDatabase): Promise<ReviewJudgeAgreementRow[]> {
  const { results } = await db
    .prepare(
      `WITH ${CURRENT_VERDICTS}
       SELECT k.target_kind AS TargetKind, k.agent AS Agent,
         CASE k.source WHEN 'random' THEN 'random' ELSE 'suspect' END AS Cases,
         SUM(v.verdict = j.verdict) AS Agreed, SUM(v.verdict <> j.verdict) AS Disagreed
       FROM review_case k
       JOIN output_judgement j ON j.target_kind = k.target_kind AND j.target_id = k.target_id
       JOIN current_verdict v ON v.target_kind = k.target_kind AND v.target_id = k.target_id
       WHERE j.status = 'judged' AND j.verdict <> 'unsure' AND v.verdict <> 'unsure'
       GROUP BY k.target_kind, k.agent, Cases
       ORDER BY Cases, k.target_kind DESC, k.agent`,
    )
    .all<Omit<ReviewJudgeAgreementRow, "Agreement">>();
  return results.map((row) => ({ ...row, Agreement: agreementRate(row.Agreed, row.Disagreed) }));
}
