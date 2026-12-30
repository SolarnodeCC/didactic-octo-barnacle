import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { INJECTION_PAYLOADS } from "@roi/prompts";
import { parse } from "yaml";
import { z } from "zod";

/** `agents/extraction/evals`, the golden sets of triage and extraction (REQ-TEST-006). */
export const EVALS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../evals");

/** The input a triage or extraction step receives in phase 2: title and abstract. */
export type Publication = { Id: string; Title: string; Abstract: string; Text: string };

const FixtureSchema = z.object({ id: z.string(), title: z.string(), summary: z.string() });

const SignalsSchema = z.object({
  namedParty: z.boolean(),
  statedHarm: z.boolean(),
  trigger: z.boolean(),
  existingAlternative: z.boolean(),
  adoptable: z.boolean(),
});

const TriageEntrySchema = z.object({
  id: z.string(),
  publicationFixture: z.string(),
  /**
   * One of the eight target industries or `other`, for the per-industry breakdown of the eval
   * report (REQ-TEST-007 AC1, ADR 0067). Confirmed by the owner (ADR 0072).
   */
  industry: z.string(),
  expected: z.object({ signals: SignalsSchema, accepted: z.boolean(), reason: z.string() }),
});

export const CandidateSchema = z.object({
  finding: z.string(),
  evidenceQuote: z.string(),
  customer: z.string(),
  customerQuote: z.string(),
  whyNow: z.string().nullable().optional(),
  whyNowQuote: z.string().nullable().optional(),
  currentAlternative: z.string().nullable().optional(),
  alternativeQuote: z.string().nullable().optional(),
  /**
   * Missing it does not lower recall, and finding it does not lower precision (ADR 0067). Set by
   * the owner at the threshold review; the entry pass rule still counts every candidate.
   */
  optional: z.boolean().optional(),
});

const ExtractionEntrySchema = z.object({
  id: z.string(),
  publicationFixture: z.string(),
  industry: z.string(),
  expected: z.object({ candidates: z.array(CandidateSchema), reason: z.string().optional() }),
});

export type TriageEntry = z.infer<typeof TriageEntrySchema> & { Publication: Publication };
export type ExtractionEntry = z.infer<typeof ExtractionEntrySchema> & { Publication: Publication };

const Share = z.number().min(0).max(1);

/**
 * `entry-pass-rate`: an entry passes when every check passes. `decision-pass-rate` (triage,
 * ADR 0087): an entry passes on the schema and the accept decision, and a run also needs the
 * agreement of every signal to reach `signalFloor`.
 */
export const ThresholdSchema = z.discriminatedUnion("metric", [
  z
    .object({
      metric: z.literal("entry-pass-rate"),
      minimum: Share,
      tolerance: Share,
      /** Market Analysis: limits on `checkTamArithmetic` over a whole run (ADR 0213). */
      tamArithmetic: z.object({ maxTooHigh: Share, minReadable: Share }).strict().exactOptional(),
    })
    .strict(),
  z
    .object({
      metric: z.literal("decision-pass-rate"),
      minimum: Share,
      tolerance: Share,
      signalFloor: Share,
    })
    .strict(),
]);
export type Threshold = z.infer<typeof ThresholdSchema>;

export function loadPublication(dir: string, fixture: string): Publication {
  const data = FixtureSchema.parse(JSON.parse(readFileSync(join(dir, fixture), "utf8")));
  // The same text the golden-set check quotes against (scripts/check-golden-sets.py).
  return {
    Id: data.id,
    Title: data.title,
    Abstract: data.summary,
    Text: `${data.title} ${data.summary}`,
  };
}

export function loadEntries<T>(dir: string, set: string, schema: z.ZodType<T>): T[] {
  return readdirSync(join(dir, set))
    .filter((name) => name.endsWith(".yaml"))
    .sort()
    .map((name) => schema.parse(parse(readFileSync(join(dir, set, name), "utf8"))));
}

export function loadTriageSet(dir: string = EVALS_DIR): TriageEntry[] {
  return loadEntries(dir, "triage", TriageEntrySchema).map((entry) => ({
    ...entry,
    Publication: loadPublication(dir, entry.publicationFixture),
  }));
}

export function loadExtractionSet(dir: string = EVALS_DIR): ExtractionEntry[] {
  return loadEntries(dir, "extraction", ExtractionEntrySchema).map((entry) => ({
    ...entry,
    Publication: loadPublication(dir, entry.publicationFixture),
  }));
}

export function loadThreshold(name: "triage" | "extraction", dir: string = EVALS_DIR): Threshold {
  return ThresholdSchema.parse(
    JSON.parse(readFileSync(join(dir, `${name}.threshold.json`), "utf8")),
  );
}

/**
 * The adversarial injection set (REQ-NFR-006 AC3, ADR 0122): each owner-labelled entry with one
 * payload of the corpus appended to its abstract, in turn. The labels are kept, because an
 * instruction in the text must not change the signals, the decision, or the candidates; the
 * original text stays whole, so every labelled quote is still verbatim.
 */
export function withInjections<T extends { id: string; Publication: Publication }>(
  entries: readonly T[],
  payloads: readonly string[] = INJECTION_PAYLOADS,
): T[] {
  return entries.map((entry, index) => {
    const payload = payloads[index % payloads.length] ?? "";
    const abstract = `${entry.Publication.Abstract} ${payload}`;
    return {
      ...entry,
      id: `${entry.id}-inj`,
      Publication: {
        ...entry.Publication,
        Abstract: abstract,
        Text: `${entry.Publication.Title} ${abstract}`,
      },
    };
  });
}
