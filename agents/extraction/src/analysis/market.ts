import {
  CompetitionOutputSchema,
  MarketAnalysisOutputSchema,
  repairModelOutput,
  type Competitor,
  type SearchResult,
} from "@roi/models";

import { report, type EntryResult, type EvalReport } from "../eval.js";
import { type Threshold } from "../golden-set.js";

import { type EntryModelFn } from "./eval.js";
import {
  type CompetitionEntry,
  type MarketAnalysisEntry,
  type RequiredCompetitor,
} from "./market-set.js";

/**
 * Evals of Market Analysis and Competition against their golden sets, on code checks only
 * (docs/kt/test/ai-evals.md, REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-013 AC4, ADR 0129). The
 * model reads frozen inputs and recorded search results; an entry passes when every check passes
 * (`entry-pass-rate`).
 */

const inRange = (value: number, [low, high]: readonly [number, number]): boolean =>
  value >= low && value <= high;

function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .split(/[^a-z0-9]+/u)
    .filter((word) => word.length > 0);
}

const compact = (text: string): string => words(text).join("");

/** True when the words of `phrase` occur in a row in `text`, or, for a long name, run together. */
export function mentions(text: string, phrase: string): boolean {
  const target = words(phrase);
  if (target.length === 0) {
    return false;
  }
  const haystack = words(text);
  for (let i = 0; i + target.length <= haystack.length; i += 1) {
    if (target.every((word, j) => haystack[i + j] === word)) {
      return true;
    }
  }
  const joined = compact(phrase);
  return joined.length >= 6 && compact(text).includes(joined);
}

function host(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./u, "");
  } catch {
    return null;
  }
}

const sameSite = (a: string | null, domain: string): boolean =>
  a !== null && (a === domain || a.endsWith(`.${domain}`));

/** Whether an output competitor is the required one, by name, alias, or site. */
export function matchesRequired(competitor: Competitor, required: RequiredCompetitor): boolean {
  const names = [required.name, ...(required.aliases ?? [])];
  if (names.some((name) => mentions(competitor.Name, name))) {
    return true;
  }
  return required.domain !== undefined && sameSite(host(competitor.Url), required.domain);
}

/** Whether a search result supports a competitor: same site, or it names it. */
export function resultSupports(result: SearchResult, competitor: Competitor): boolean {
  const site = host(competitor.Url);
  if (site !== null && sameSite(host(result.Url), site)) {
    return true;
  }
  return mentions(`${result.Title} ${result.Snippet}`, competitor.Name);
}

/** The result a `Source` number names, or null when it names none. */
function cited(results: readonly SearchResult[], source: number | null | undefined) {
  return typeof source === "number" ? (results[source - 1] ?? null) : undefined;
}

/**
 * Market Analysis: the SAM midpoint in EUR within the labelled range (one order of magnitude
 * either way), the CAGR in range, an expected SAM geography, and every cited source one of the
 * results given.
 */
export async function runMarketAnalysisEval(
  entries: readonly MarketAnalysisEntry[],
  model: EntryModelFn<MarketAnalysisEntry>,
  threshold: Threshold,
): Promise<EvalReport> {
  const results: EntryResult[] = [];
  for (const entry of entries) {
    const failures: string[] = [];
    const repaired = repairModelOutput(await model(entry), MarketAnalysisOutputSchema);
    const parsed = repaired.Ok ? MarketAnalysisOutputSchema.safeParse(repaired.Value) : null;
    if (!parsed?.success) {
      failures.push("schema");
    } else {
      const out = parsed.data;
      if (out.SAM.Low.Currency !== "EUR") {
        failures.push("sam-currency");
      } else if (
        !inRange((out.SAM.Low.Amount + out.SAM.High.Amount) / 2, entry.expected.samRangeEur)
      ) {
        failures.push("sam");
      }
      if (!inRange(out.GrowthRate.CagrPercent, entry.expected.cagrRange)) {
        failures.push("growth");
      }
      const geography = out.SAM.Geography.trim().toLowerCase();
      if (!entry.expected.geographies.some((g) => g.toLowerCase() === geography)) {
        failures.push("geography");
      }
      const sources = [out.TAM.Source, out.SAM.Source, out.GrowthRate.Source];
      if (sources.some((source) => cited(entry.Results, source) === null)) {
        failures.push("evidence:Source");
      }
    }
    results.push({
      Id: entry.id,
      Passed: failures.length === 0,
      Failures: failures,
      Repairs: repaired.Repairs,
    });
  }
  return report(results, threshold);
}

/**
 * Competition: every required competitor listed, Saturation in range, and every verified
 * competitor citing a result that supports it (REQ-AGENT-013 AC4). The contract already refuses
 * GapStrength 5 next to a direct competitor.
 */
export async function runCompetitionEval(
  entries: readonly CompetitionEntry[],
  model: EntryModelFn<CompetitionEntry>,
  threshold: Threshold,
): Promise<EvalReport> {
  const results: EntryResult[] = [];
  for (const entry of entries) {
    const failures: string[] = [];
    const repaired = repairModelOutput(await model(entry), CompetitionOutputSchema);
    const parsed = repaired.Ok ? CompetitionOutputSchema.safeParse(repaired.Value) : null;
    if (!parsed?.success) {
      failures.push("schema");
    } else {
      const out = parsed.data;
      entry.expected.competitorsInclude.forEach((required, index) => {
        if (!out.Competitors.some((competitor) => matchesRequired(competitor, required))) {
          failures.push(`competitor:${index}`);
        }
      });
      if (!inRange(out.Saturation, entry.expected.saturationRange)) {
        failures.push("saturation");
      }
      for (const competitor of out.Competitors) {
        const result = cited(entry.Results, competitor.Source);
        if (result === null) {
          failures.push("evidence:Source");
        } else if (competitor.Verified && result && !resultSupports(result, competitor)) {
          failures.push("evidence:Verified");
        }
      }
    }
    results.push({
      Id: entry.id,
      Passed: failures.length === 0,
      Failures: [...new Set(failures)],
      Repairs: repaired.Repairs,
    });
  }
  return report(results, threshold);
}
