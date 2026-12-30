import {
  customerQuoteOverlaps,
  normalisedCustomer,
  QualitySectionSchema,
  type QualityMetric,
  type QualitySection,
} from "@roi/models";

import { notify } from "../alerts/notify.js";
import { industriesForTopics } from "../normalize/scope.js";
import { type PipelineDeps } from "../queue/deps.js";
import { registryIndexes } from "../store/embedding-index-repo.js";
import { type SqlDatabase } from "../store/sql.js";
import { NumberListSchema, parseJsonWith, StringListSchema } from "../parse-json.js";

/** A rate of the day before it is compared with its baseline. */
type Rate = { Metric: string; Value: number; Items: number };

/** The triage signals, by column, as they are named in the quality section. */
const SIGNALS = [
  ["signal_named_party", "named_party"],
  ["signal_stated_harm", "stated_harm"],
  ["signal_trigger", "trigger"],
  ["signal_existing_alternative", "existing_alternative"],
  ["signal_adoptable", "adoptable"],
] as const;

/** Most publications whose neighbours are looked up for near-duplicates in one report. */
const NEAR_DUPLICATE_PUBLICATIONS = 100;
const NEAR_DUPLICATE_TOP_K = 10;

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function rate(metric: string, numerator: number, items: number): Rate | null {
  return items > 0 ? { Metric: metric, Value: round(numerator / items), Items: items } : null;
}

function dayOffset(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Rates of the run's model decisions. `triage.pass_rate` is the share that passed the score cut:
 * every decision but `low-score`, whether the admission then admitted it, deferred it by the daily
 * limit, or a retraction decided it. It does not read `accepted`, which the admission sets under
 * the daily limit, so the rate does not move with the limit (ADR 0142).
 */
async function triageRates(db: SqlDatabase, runId: string): Promise<Rate[]> {
  const sums = SIGNALS.map(([column]) => `COALESCE(SUM(${column}), 0) AS ${column}`).join(", ");
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(COALESCE(reason, '') <> 'low-score'), 0) AS passed,
         ${sums}
       FROM triage_decision WHERE run_id = ? AND model IS NOT NULL`,
    )
    .bind(runId)
    .first<Record<string, number>>();
  const n = row?.n ?? 0;
  return [
    rate("triage.pass_rate", row?.passed ?? 0, n),
    ...SIGNALS.map(([column, name]) => rate(`triage.signal.${name}`, row?.[column] ?? 0, n)),
  ].filter((item): item is Rate => item !== null);
}

/** Repair rate per agent and prompt version of the candidate runs of this processing run. */
async function agentRepairRates(db: SqlDatabase, runId: string): Promise<Rate[]> {
  const { results } = await db
    .prepare(
      `SELECT a.agent AS agent,
              COALESCE(json_extract(a.envelope_json, '$.PromptVersion'), '') AS prompt_version,
              COUNT(*) AS outputs,
              COALESCE(SUM(CASE WHEN COALESCE(json_array_length(a.envelope_json, '$.Repairs'), 0) > 0
                           THEN 1 ELSE 0 END), 0) AS repaired
       FROM agent_output a
       JOIN pipeline_run r ON r.id = a.pipeline_run_id
       WHERE r.processing_run_id = ?
       GROUP BY a.agent, prompt_version
       ORDER BY a.agent, prompt_version`,
    )
    .bind(runId)
    .all<{ agent: string; prompt_version: string; outputs: number; repaired: number }>();
  return results
    .map((row) =>
      rate(
        `${row.agent}.${row.prompt_version === "" ? "unknown" : row.prompt_version}.repair_rate`,
        row.repaired,
        row.outputs,
      ),
    )
    .filter((item): item is Rate => item !== null);
}

async function modelCallRates(db: SqlDatabase, runId: string): Promise<Rate[]> {
  const { results } = await db
    .prepare(
      `SELECT step_name,
              COALESCE(SUM(attempt = 1), 0) AS first,
              COALESCE(SUM(attempt = 1 AND outcome = 'ok'), 0) AS first_ok,
              COALESCE(SUM(attempt > 1 AND outcome = 'ok'), 0) AS repaired
       FROM model_call
       WHERE run_kind = 'processing' AND run_id = ? AND step_name IN ('triage', 'extraction')
       GROUP BY step_name ORDER BY step_name`,
    )
    .bind(runId)
    .all<{ step_name: string; first: number; first_ok: number; repaired: number }>();
  return results.flatMap((row) =>
    [
      rate(`${row.step_name}.first_attempt_valid`, row.first_ok, row.first),
      rate(`${row.step_name}.repair_rate`, row.repaired, row.first),
    ].filter((item): item is Rate => item !== null),
  );
}

type ExtractionRow = {
  publication_id: string;
  input_mode: string;
  confidence: number;
  candidate_count: number;
  quote_positions_json: string;
  topics_json: string;
  accepted: number | null;
};

type CandidateRow = {
  publication_id: string;
  customer: string;
  customer_quote: string;
  why_now_quote: string | null;
  alternative_quote: string | null;
  signal_trigger: number | null;
  signal_existing_alternative: number | null;
};

/**
 * Possible near-duplicate opportunities (REQ-NFR-023 AC2): pairs of candidates whose
 * publications are nearest neighbours at a cosine of at least `monitor.near_duplicate_cosine`
 * in the current index and that share a normalised `Customer`. It reads stored vectors only,
 * so it makes no embedding call. Null when no vector index is bound.
 */
async function nearDuplicates(
  deps: PipelineDeps,
  candidates: CandidateRow[],
  cosine: number,
): Promise<number | null> {
  const embedding = deps.Embedding;
  if (!embedding) {
    return null;
  }
  const current = (await registryIndexes(deps.Db, embedding.Environment)).find(
    (entry) => entry.Current,
  );
  const index = current ? embedding.Indexes[current.Binding] : undefined;
  if (!index) {
    return null;
  }
  const customersOf = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    const set = customersOf.get(candidate.publication_id) ?? new Set<string>();
    set.add(normalisedCustomer(candidate.customer));
    customersOf.set(candidate.publication_id, set);
  }
  const pairs = new Set<string>();
  for (const [publicationId, customers] of [...customersOf].slice(0, NEAR_DUPLICATE_PUBLICATIONS)) {
    const [stored] = await index.getByIds([publicationId]);
    if (!stored) {
      continue;
    }
    const { matches } = await index.query(Array.from(stored.values), {
      topK: NEAR_DUPLICATE_TOP_K,
      returnMetadata: "none",
    });
    for (const match of matches) {
      if (match.id === publicationId || match.score < cosine) {
        continue;
      }
      const { results } = await deps.Db.prepare(
        "SELECT customer FROM candidate WHERE publication_id = ? AND hidden_reason IS NULL",
      )
        .bind(match.id)
        .all<{ customer: string }>();
      if (results.some((row) => customers.has(normalisedCustomer(row.customer)))) {
        pairs.add([publicationId, match.id].sort().join("|"));
      }
    }
  }
  return pairs.size;
}

/**
 * The quality rates and histograms of one daily run, from stored rows only (REQ-NFR-023 AC1,
 * ADR 0071). Each rate carries the items behind it; a rate with no items is left out.
 */
export async function qualityRates(
  deps: PipelineDeps,
  runId: string,
  counts: Record<string, number>,
  nearDuplicateCosine: number,
): Promise<Omit<QualitySection, "Metrics" | "StartUp"> & { Rates: Rate[] }> {
  const db = deps.Db;
  const extractions = (
    await db
      .prepare(
        `SELECT e.publication_id, e.input_mode, e.confidence, e.candidate_count,
                e.quote_positions_json, p.topics_json, t.accepted
         FROM extraction_result e
         JOIN publication p ON p.id = e.publication_id
         LEFT JOIN triage_decision t ON t.publication_id = e.publication_id
         WHERE e.run_id = ?`,
      )
      .bind(runId)
      .all<ExtractionRow>()
  ).results;
  const candidates = (
    await db
      .prepare(
        `SELECT c.publication_id, c.customer, c.customer_quote, c.why_now_quote,
                c.alternative_quote, t.signal_trigger, t.signal_existing_alternative
         FROM candidate c
         JOIN extraction_result e ON e.id = c.extraction_result_id
         LEFT JOIN triage_decision t ON t.publication_id = c.publication_id
         WHERE e.run_id = ? AND c.hidden_reason IS NULL`,
      )
      .bind(runId)
      .all<CandidateRow>()
  ).results;

  const n = extractions.length;
  const stored = counts.CandidatesStored ?? 0;
  const dropped = counts.CandidatesDropped ?? 0;
  const accepted = extractions.filter((row) => row.accepted === 1);
  const withTrigger = candidates.filter((row) => row.signal_trigger === 1);
  const withAlternative = candidates.filter((row) => row.signal_existing_alternative === 1);

  const rates = [
    ...(await triageRates(db, runId)),
    rate(
      "extraction.empty_share",
      extractions.filter((row) => row.candidate_count === 0).length,
      n,
    ),
    rate(
      "extraction.candidates_per_publication",
      extractions.reduce((sum, row) => sum + row.candidate_count, 0),
      n,
    ),
    rate(
      "extraction.abstract_only_share",
      extractions.filter((row) => row.input_mode === "abstract").length,
      n,
    ),
    ...(await modelCallRates(db, runId)),
    ...(await agentRepairRates(db, runId)),
    rate("extraction.drop_rate", dropped, stored + dropped),
    rate("extraction.quote_drop_rate", counts.DroppedQuote ?? 0, stored + dropped),
    // The report-only check of ADR 0066.
    rate(
      "extraction.customer_quote_no_overlap",
      candidates.filter((row) => !customerQuoteOverlaps(row.customer, row.customer_quote)).length,
      candidates.length,
    ),
    rate(
      "agreement.accepted_without_candidate",
      accepted.filter((row) => row.candidate_count === 0).length,
      accepted.length,
    ),
    rate(
      "agreement.trigger_with_why_now",
      withTrigger.filter((row) => row.why_now_quote !== null).length,
      withTrigger.length,
    ),
    rate(
      "agreement.existing_alternative_with_quote",
      withAlternative.filter((row) => row.alternative_quote !== null).length,
      withAlternative.length,
    ),
  ].filter((item): item is Rate => item !== null);

  const confidence = Array.from({ length: 10 }, () => 0);
  const positions = Array.from({ length: 10 }, () => 0);
  const industries: Record<string, number> = {};
  for (const row of extractions) {
    const tenth = Math.min(9, Math.floor(row.confidence * 10));
    confidence[tenth] = (confidence[tenth] ?? 0) + 1;
    const stored = parseJsonWith(
      NumberListSchema,
      row.quote_positions_json,
      "extraction_result.quote_positions_json",
    );
    stored.forEach((count, i) => {
      if (i < 10) {
        positions[i] = (positions[i] ?? 0) + count;
      }
    });
    const topics = parseJsonWith(StringListSchema, row.topics_json, "publication.topics_json");
    for (const industry of industriesForTopics({
      OpenAlexNames: topics,
      ArxivCategories: topics,
    })) {
      industries[industry] = (industries[industry] ?? 0) + 1;
    }
  }

  return {
    Rates: rates,
    ConfidenceHistogram: confidence,
    QuotePositions: positions,
    Industries: industries,
    NearDuplicates: await nearDuplicates(deps, candidates, nearDuplicateCosine),
  };
}

/** One stored rate: its value and the items behind it. */
export type DayRate = { Value: number; Items: number };

type Monitor = NonNullable<PipelineDeps["Monitor"]>;

/** The rate over several days, weighted by the items of each day; null without items. */
function pooled(rates: readonly DayRate[]): DayRate | null {
  const items = rates.reduce((sum, item) => sum + item.Items, 0);
  if (items === 0) {
    return null;
  }
  const events = rates.reduce((sum, item) => sum + item.Value * item.Items, 0);
  return { Value: events / items, Items: items };
}

/**
 * How far the window's events lie from the events the baseline predicts, in standard deviations
 * of a count (the square root of the expected count). A small count moves by half by chance, so
 * the relative band alone cannot tell noise from a change (ADR 0200).
 */
function deviations(window: DayRate, baseline: number): number {
  const expected = baseline * window.Items;
  return Math.abs(window.Value * window.Items - expected) / Math.sqrt(expected);
}

/**
 * Compares the last `monitor.window_days` of a rate, the day included, with the
 * `monitor.baseline_days` before them (ADR 0206). Both are weighted by items, so a rare rate
 * keeps its events: at 43 candidates a day the daily median of a 1 % rate is 0.
 */
export function compareWithBaseline(
  window: readonly DayRate[],
  before: readonly DayRate[],
  monitor: Pick<Monitor, "DriftBand" | "MinWindowItems" | "MinExpectedEvents" | "MinDeviations">,
): { Window: DayRate | null; Baseline: number | null; Drift: boolean } {
  const recent = pooled(window);
  const baseline = pooled(before)?.Value ?? null;
  const drift =
    recent !== null &&
    baseline !== null &&
    baseline > 0 &&
    recent.Items >= monitor.MinWindowItems &&
    Math.max(recent.Value, baseline) * recent.Items >= monitor.MinExpectedEvents &&
    Math.abs(recent.Value - baseline) / baseline > monitor.DriftBand &&
    deviations(recent, baseline) >= monitor.MinDeviations;
  return { Window: recent, Baseline: baseline, Drift: drift };
}

/**
 * The quality section of a daily run (REQ-NFR-023, ADR 0071, ADR 0206). Each rate is stored for
 * its day, and its last `monitor.window_days` are compared with the `monitor.baseline_days`
 * before them. A relative move of more than `monitor.drift_band`, on at least
 * `monitor.min_window_items` items, is a drift and raises a `quality-drift` alert (REQ-NFR-019),
 * at most one per metric in `monitor.window_days`, because the same events stay in the window
 * that long. A baseline of 0 is reported without alerting, because a relative move from 0 is
 * undefined. So is a rate that stands for fewer than `monitor.min_expected_events` events in the
 * window, both at its value and at the baseline (ADR 0147). Until a full window and baseline lie
 * behind the first processing day, nothing alerts (AC4).
 */
export async function qualitySection(
  deps: PipelineDeps,
  run: { RunId: string; Day: string; Counts: Record<string, number> },
): Promise<QualitySection | null> {
  const monitor = deps.Monitor;
  if (!monitor) {
    return null;
  }
  const db = deps.Db;
  const { Rates, ...rest } = await qualityRates(
    deps,
    run.RunId,
    run.Counts,
    monitor.NearDuplicateCosine,
  );
  const first = await db
    .prepare("SELECT MIN(day) AS day FROM processing_run WHERE kind = 'daily'")
    .first<{ day: string | null }>();
  const startUp =
    first?.day === null ||
    first?.day === undefined ||
    run.Day < dayOffset(first.day, monitor.BaselineDays + monitor.WindowDays - 1);
  const windowFrom = dayOffset(run.Day, 1 - monitor.WindowDays);
  const from = dayOffset(windowFrom, -monitor.BaselineDays);

  const metrics: QualityMetric[] = [];
  for (const item of Rates) {
    const { results } = await db
      .prepare(
        "SELECT day, value, items FROM quality_metric WHERE metric = ? AND day >= ? AND day < ? ORDER BY day",
      )
      .bind(item.Metric, from, run.Day)
      .all<{ day: string; value: number; items: number }>();
    const days = results.map((row) => ({ Day: row.day, Value: row.value, Items: row.items }));
    const compared = compareWithBaseline(
      [...days.filter((row) => row.Day >= windowFrom), item],
      days.filter((row) => row.Day < windowFrom),
      monitor,
    );
    metrics.push({
      Metric: item.Metric,
      Value: item.Value,
      Items: item.Items,
      Window: compared.Window && {
        Value: round(compared.Window.Value),
        Items: compared.Window.Items,
      },
      Baseline: compared.Baseline === null ? null : round(compared.Baseline),
      Drift: !startUp && compared.Drift,
    });
  }

  await db.batch(
    metrics.map((metric) =>
      db
        .prepare(
          `INSERT INTO quality_metric (day, metric, value, items) VALUES (?, ?, ?, ?)
           ON CONFLICT (day, metric) DO UPDATE SET value = excluded.value, items = excluded.items`,
        )
        .bind(run.Day, metric.Metric, metric.Value, metric.Items),
    ),
  );
  for (const metric of metrics.filter((item) => item.Drift)) {
    await notify(deps, {
      Type: "quality-drift",
      Source: metric.Metric,
      RunId: run.RunId,
      QuietDays: monitor.WindowDays,
      // Short enough for the 160 characters of an alert summary; the source names the metric.
      Summary: `${String(metric.Window?.Value)} on ${String(metric.Window?.Items)} items in the ${monitor.WindowDays} days to ${run.Day}, against ${String(metric.Baseline)} in the ${monitor.BaselineDays} days before (ADR 0206).`,
    });
  }
  return QualitySectionSchema.parse({ Metrics: metrics, ...rest, StartUp: startUp });
}
