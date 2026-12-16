import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  loadRecording,
  type RecordingStore,
  type SearchRecordingManifest,
} from "@roi/agent-market";
import { type SearchResult } from "@roi/models";
import { type MarketContext } from "@roi/prompts";
import { z } from "zod";

import { ThresholdSchema, loadEntries, loadPublication, type Threshold } from "../golden-set.js";

import {
  ProblemDiscoveryEntrySchema,
  ResearchAnalystEntrySchema,
  readYaml,
  resolveCandidate,
  type Candidate,
} from "./golden-set.js";

/**
 * The golden sets of Market Analysis and Competition (REQ-TEST-005, `agents/market/evals`,
 * ADR 0129). Each entry reads the frozen inputs of the analysis sets (candidate, Research Analyst
 * handoff, Problem Discovery facts) and the recorded search results its `searches` name, replayed
 * from the private store (ADR 0039). Paths are relative to `agents/market/evals`.
 */
export const MARKET_EVALS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../market/evals",
);

const RecordingId = z.string().regex(/^rec-\d{4}$/u);

const RefsSchema = z.object({
  id: z.string(),
  publicationFixture: z.string(),
  candidateRef: z.string(),
  researchAnalystRef: z.string(),
  problemDiscoveryRef: z.string(),
  searches: z.array(RecordingId).min(1),
  notes: z.string().optional(),
});
type Refs = z.infer<typeof RefsSchema>;

export const MarketAnalysisEntrySchema = RefsSchema.extend({
  expected: z.object({
    /** SAM midpoint in EUR; at most two decades wide, one order of magnitude either way. */
    samRangeEur: z.tuple([z.number().positive(), z.number().positive()]),
    cagrRange: z.tuple([z.number(), z.number()]),
    /** The SAM geographies that pass, compared without case. */
    geographies: z.array(z.string().min(1)).min(1),
  }),
});

export const RequiredCompetitorSchema = z.object({
  name: z.string().min(1),
  aliases: z.array(z.string().min(1)).optional(),
  domain: z.string().optional(),
});
export type RequiredCompetitor = z.infer<typeof RequiredCompetitorSchema>;

export const CompetitionEntrySchema = RefsSchema.extend({
  expected: z.object({
    competitorsInclude: z.array(RequiredCompetitorSchema).min(1).max(3),
    saturationRange: z.tuple([z.number().int(), z.number().int()]),
  }),
});

type Frozen = {
  Context: MarketContext;
  /** The recorded results of `searches`, in order; the prompt numbers them from 1. */
  Results: SearchResult[];
  Candidate: Candidate;
  Publication: { Id: string };
};

export type MarketAnalysisEntry = z.infer<typeof MarketAnalysisEntrySchema> & Frozen;
export type CompetitionEntry = z.infer<typeof CompetitionEntrySchema> & Frozen;

/**
 * The frozen candidate, Research Analyst handoff, and Problem Discovery facts that an entry's
 * refs name; the Startup Generator set builds its context on the same lines (ADR 0138).
 */
export function frozenMarketContext(
  dir: string,
  entry: Pick<Refs, "candidateRef" | "researchAnalystRef" | "problemDiscoveryRef">,
): MarketContext & { Candidate0: Candidate } {
  const candidate = resolveCandidate(dir, entry.candidateRef);
  const ra = readYaml(dir, entry.researchAnalystRef, ResearchAnalystEntrySchema).handoff;
  const pd = readYaml(dir, entry.problemDiscoveryRef, ProblemDiscoveryEntrySchema).expected;
  const [low, high] = pd.painLevelRange;
  return {
    Candidate0: candidate,
    Candidate: {
      Finding: candidate.finding,
      Customer: candidate.customer,
      WhyNow: candidate.whyNow ?? null,
      WhyNowQuote: candidate.whyNowQuote ?? null,
      CurrentAlternative: candidate.currentAlternative ?? null,
      AlternativeQuote: candidate.alternativeQuote ?? null,
    },
    ResearchAnalyst: { Maturity: ra.maturity, Industry: ra.industry, Technology: ra.technology },
    // The golden set holds the facts of the Problem Discovery output, not a full output.
    ProblemDiscovery: {
      Problem: pd.requiredFacts.join("; "),
      CustomerIndustry: pd.customerIndustry,
      PainLevel: low === high ? String(low) : `${low} to ${high}`,
    },
  };
}

async function freeze<E extends Refs>(
  dir: string,
  entry: E,
  manifests: ReadonlyMap<string, SearchRecordingManifest>,
  store: RecordingStore | null,
): Promise<E & Frozen> {
  const { Candidate0, ...ctx } = frozenMarketContext(dir, entry);
  const results: SearchResult[] = [];
  for (const id of entry.searches) {
    const manifest = manifests.get(id);
    if (manifest === undefined) {
      throw new Error(`${entry.id} names ${id}, which has no manifest`);
    }
    if (store !== null) {
      results.push(...(await loadRecording(manifest, store)));
    }
  }
  return {
    ...entry,
    Context: ctx,
    Results: results,
    Candidate: Candidate0,
    Publication: { Id: loadPublication(dir, entry.publicationFixture).Id },
  };
}

/**
 * The Market Analysis set with its recorded results. With a null store no recording is replayed
 * and every entry has no results: a dry run answers with the labels, which cite none, and needs
 * no access to the private bucket (ADR 0179).
 */
export async function loadMarketAnalysisSet(
  manifests: ReadonlyMap<string, SearchRecordingManifest>,
  store: RecordingStore | null,
  dir: string = MARKET_EVALS_DIR,
): Promise<MarketAnalysisEntry[]> {
  const entries = loadEntries(dir, "market-analysis", MarketAnalysisEntrySchema);
  return Promise.all(entries.map((entry) => freeze(dir, entry, manifests, store)));
}

/** The Competition set with its recorded results; a null store replays none, as above. */
export async function loadCompetitionSet(
  manifests: ReadonlyMap<string, SearchRecordingManifest>,
  store: RecordingStore | null,
  dir: string = MARKET_EVALS_DIR,
): Promise<CompetitionEntry[]> {
  const entries = loadEntries(dir, "competition", CompetitionEntrySchema);
  return Promise.all(entries.map((entry) => freeze(dir, entry, manifests, store)));
}

export function loadMarketThreshold(
  name: "market-analysis" | "competition",
  dir: string = MARKET_EVALS_DIR,
): Threshold {
  return ThresholdSchema.parse(
    JSON.parse(readFileSync(join(dir, `${name}.threshold.json`), "utf8")),
  );
}
