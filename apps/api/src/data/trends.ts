import {
  IndustrySchema,
  TRENDS_DEFAULT_MONTHS,
  TRENDS_TOP_TOPICS,
  monthsBetween,
  shiftMonth,
  type TrendsQuery,
  type TrendsResponse,
} from "@roi/models";

import { type SqlDatabase, type SqlValue } from "../sql.js";

/**
 * `GET /api/v1/trends` (REQ-DASH-003, ADR 0164). Months are months of publication. Industries
 * count complete opportunities by the industries of their latest Research Analyst output.
 * Topics count publications, retracted ones left out, by their stored primary OpenAlex topic;
 * every topic query reads the `(published_at, retracted, primary_topic)` index only. These
 * are shared pipeline tables, so no organization filter applies.
 */

const INDUSTRY_SQL = `
SELECT substr(p.published_at, 1, 7) AS month, j.value AS industry, count(*) AS n
FROM opportunity o
JOIN candidate c ON c.id = o.candidate_id
JOIN publication p ON p.id = c.publication_id
JOIN agent_output a ON a.id = (
  SELECT a2.id FROM agent_output a2
  WHERE a2.candidate_id = o.candidate_id AND a2.agent = 'ResearchAnalyst'
  ORDER BY a2.created_at DESC LIMIT 1)
JOIN json_each(a.output_json, '$.Industry') j
WHERE o.pipeline_status = 'complete' AND p.published_at >= ? AND p.published_at < ?
GROUP BY month, industry`;

const TOP_TOPICS_SQL = `
SELECT primary_topic AS topic, count(*) AS n FROM publication
WHERE published_at >= ? AND published_at < ? AND retracted = 0 AND primary_topic IS NOT NULL
GROUP BY primary_topic
ORDER BY n DESC, primary_topic ASC
LIMIT ?`;

const TOPIC_MONTHS_SQL = `
SELECT substr(published_at, 1, 7) AS month, primary_topic AS topic, count(*) AS n
FROM publication
WHERE published_at >= ? AND published_at < ? AND retracted = 0
  AND primary_topic IN (SELECT value FROM json_each(?))
GROUP BY month, topic`;

const MONTH_TOTALS_SQL = `
SELECT substr(published_at, 1, 7) AS month, count(*) AS total, count(primary_topic) AS topical
FROM publication
WHERE published_at >= ? AND published_at < ? AND retracted = 0
GROUP BY month`;

/** The publication queries, which must read the covering index only (ADR 0164). */
export const TOPIC_QUERIES = [TOP_TOPICS_SQL, TOPIC_MONTHS_SQL, MONTH_TOTALS_SQL];

async function rows<T>(db: SqlDatabase, sql: string, ...values: SqlValue[]): Promise<T[]> {
  return (
    await db
      .prepare(sql)
      .bind(...values)
      .all<T>()
  ).results;
}

/** The range asked for; a missing end makes a range of the default length, up to this month. */
export function trendsRange(query: TrendsQuery, now: Date): { From: string; To: string } {
  const back = TRENDS_DEFAULT_MONTHS - 1;
  if (query.from !== undefined && query.to !== undefined) return { From: query.from, To: query.to };
  if (query.from !== undefined) return { From: query.from, To: shiftMonth(query.from, back) };
  const to = query.to ?? now.toISOString().slice(0, 7);
  return { From: shiftMonth(to, -back), To: to };
}

function countsOf(months: string[], rows: { month: string; n: number }[]): number[] {
  const byMonth = new Map(rows.map((row) => [row.month, row.n]));
  return months.map((month) => byMonth.get(month) ?? 0);
}

export async function trends(
  db: SqlDatabase,
  query: TrendsQuery,
  now: Date,
): Promise<TrendsResponse> {
  const { From, To } = trendsRange(query, now);
  const months = monthsBetween(From, To);
  const start = `${From}-01`;
  const end = `${shiftMonth(To, 1)}-01`;

  const industryRows = await rows<{ month: string; industry: string; n: number }>(
    db,
    INDUSTRY_SQL,
    start,
    end,
  );
  const industries = IndustrySchema.options.flatMap((industry) => {
    const matching = industryRows.filter((row) => row.industry === industry);
    return matching.length === 0
      ? []
      : [{ Industry: industry, Counts: countsOf(months, matching) }];
  });

  const top = await rows<{ topic: string; n: number }>(
    db,
    TOP_TOPICS_SQL,
    start,
    end,
    TRENDS_TOP_TOPICS,
  );
  const topicRows =
    top.length === 0
      ? []
      : await rows<{ month: string; topic: string; n: number }>(
          db,
          TOPIC_MONTHS_SQL,
          start,
          end,
          JSON.stringify(top.map((row) => row.topic)),
        );
  const totals = await rows<{ month: string; total: number; topical: number }>(
    db,
    MONTH_TOTALS_SQL,
    start,
    end,
  );

  const topics = top.map((row) => ({
    Topic: row.topic,
    Other: false,
    Counts: countsOf(
      months,
      topicRows.filter((entry) => entry.topic === row.topic),
    ),
  }));
  const topical = countsOf(
    months,
    totals.map((row) => ({ month: row.month, n: row.topical })),
  );
  const other = topical.map(
    (count, index) => count - topics.reduce((sum, topic) => sum + (topic.Counts[index] ?? 0), 0),
  );
  if (other.some((count) => count > 0)) {
    topics.push({ Topic: "Other", Other: true, Counts: other });
  }
  const withoutTopic = totals.reduce((sum, row) => sum + row.total - row.topical, 0);

  return {
    From,
    To,
    Months: months,
    Industries: industries,
    Topics: topics,
    WithoutTopic: withoutTopic,
  };
}
