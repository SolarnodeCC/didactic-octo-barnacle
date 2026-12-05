import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { StartupGeneratorOutputSchema } from "@roi/models";
import { type StartupGeneratorInput } from "@roi/prompts";
import { z } from "zod";

import { ThresholdSchema, loadEntries, loadPublication, type Threshold } from "../golden-set.js";

import { RelevanceEntrySchema, readYaml, type Candidate } from "./golden-set.js";
import {
  CompetitionEntrySchema,
  MarketAnalysisEntrySchema,
  frozenMarketContext,
} from "./market-set.js";

/**
 * The golden set of the Startup Generator (REQ-TEST-005, `agents/startup/evals`, ADR 0138).
 * Each entry reads the labels of the analysis and market entries it references and its own
 * `handoff`, and builds one frozen input from them, so every model answers the same input.
 * Paths are relative to `agents/startup/evals`.
 */
export const STARTUP_EVALS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../startup/evals",
);

const Terms = z.array(z.string().min(1)).min(1);

export const StartupEntrySchema = z.object({
  id: z.string(),
  publicationFixture: z.string(),
  candidateRef: z.string(),
  researchAnalystRef: z.string(),
  problemDiscoveryRef: z.string(),
  relevanceRef: z.string(),
  marketAnalysisRef: z.string(),
  competitionRef: z.string(),
  handoff: z.object({
    relevanceConstraints: z.array(z.string().min(1)).min(1).max(3),
    competitionGap: z.string().min(1),
    competitionDifferentiation: z.string().min(1),
  }),
  expected: z.object({
    opportunityTypes: z.array(StartupGeneratorOutputSchema.shape.OpportunityType).min(1).max(2),
    businessModels: z.array(StartupGeneratorOutputSchema.shape.BusinessModel).min(1).max(3),
    customerTerms: Terms,
    uspTerms: Terms,
    constraintTerms: Terms,
    /** Present exactly when the candidate names a why-now trigger. */
    whyNowTerms: Terms.optional(),
  }),
  notes: z.string().optional(),
});

export type StartupEntry = z.infer<typeof StartupEntrySchema> & {
  Input: StartupGeneratorInput;
  Candidate: Candidate;
  Publication: { Id: string };
};

/** The geometric middle of a range, so a range of two decades gives one decade either side. */
const geometricMiddle = ([low, high]: readonly [number, number]): number => Math.sqrt(low * high);

/** The frozen input of one entry; `agents/startup/evals/README.md` describes how it is built. */
export function frozenStartupInput(
  dir: string,
  entry: z.infer<typeof StartupEntrySchema>,
): { Input: StartupGeneratorInput; Candidate: Candidate } {
  const { Candidate0, ...market } = frozenMarketContext(dir, entry);
  const ma = readYaml(dir, entry.marketAnalysisRef, MarketAnalysisEntrySchema).expected;
  const co = readYaml(dir, entry.competitionRef, CompetitionEntrySchema).expected;
  const re = readYaml(dir, entry.relevanceRef, RelevanceEntrySchema).expected;
  const sam = geometricMiddle(ma.samRangeEur);
  const [cagrLow, cagrHigh] = ma.cagrRange;
  const [satLow, satHigh] = co.saturationRange;
  const hasTrigger = market.Candidate.WhyNow !== null;
  if (hasTrigger !== (entry.expected.whyNowTerms !== undefined)) {
    throw new Error(
      `${entry.id}: whyNowTerms must be given exactly when the candidate names a why-now trigger`,
    );
  }
  return {
    Candidate: Candidate0,
    Input: {
      ...market,
      MarketAnalysis: {
        SamLow: { Amount: Math.round(sam / 2), Currency: "EUR" },
        SamHigh: { Amount: Math.round(sam * 2), Currency: "EUR" },
        Geography: ma.geographies[0] ?? "",
        CagrPercent: (cagrLow + cagrHigh) / 2,
      },
      Competition: {
        Competitors: co.competitorsInclude.map((c) => c.name),
        Saturation: Math.round((satLow + satHigh) / 2),
        Gap: entry.handoff.competitionGap,
        Differentiation: entry.handoff.competitionDifferentiation,
      },
      Relevance: {
        BestIndustry: re.bestIndustry,
        ImplementationEffort: re.implementationEffort,
        Constraints: entry.handoff.relevanceConstraints,
      },
    },
  };
}

export function loadStartupGeneratorSet(dir: string = STARTUP_EVALS_DIR): StartupEntry[] {
  return loadEntries(dir, "startup-generator", StartupEntrySchema).map((entry) => ({
    ...entry,
    ...frozenStartupInput(dir, entry),
    Publication: { Id: loadPublication(dir, entry.publicationFixture).Id },
  }));
}

export function loadStartupThreshold(dir: string = STARTUP_EVALS_DIR): Threshold {
  return ThresholdSchema.parse(
    JSON.parse(readFileSync(join(dir, "startup-generator.threshold.json"), "utf8")),
  );
}
