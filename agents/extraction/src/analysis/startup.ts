import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import {
  StartupGeneratorOutputSchema,
  repairModelOutput,
  type StartupGeneratorOutput,
} from "@roi/models";
import { startupContextLines, type StartupGeneratorInput } from "@roi/prompts";
import { z } from "zod";

import { report, type EntryResult, type EvalReport } from "../eval.js";
import { type Threshold } from "../golden-set.js";

import { type EntryModelFn } from "./eval.js";
import { askJudge, type JudgeOptions } from "./judge.js";
import { mentions } from "./market.js";
import { type StartupEntry } from "./startup-set.js";

/**
 * The Startup Generator eval (docs/kt/test/ai-evals.md, REQ-AGENT-005, REQ-AGENT-015, ADR 0138).
 * Code checks decide whether an entry passes (`entry-pass-rate`); the rubric judge grades the
 * value proposition, the next steps, and the validation brief, and its verdicts are reported
 * only until it is calibrated against the owner.
 */

/**
 * Whether the judge's verdicts decide an entry. A judge decides only once it agrees with the
 * owner on at least 90 % of the criteria of at least 20 outputs (ADR 0138); it has no
 * calibration yet.
 */
export const STARTUP_JUDGE_GATE = false;

/** The criteria of `startup-generator.rubric.md`, in its order. */
export const BRIEF_CRITERIA = [
  "value-proposition",
  "next-steps",
  "brief:problem",
  "brief:customer",
  "brief:market",
  "brief:reason-to-win",
  "brief:why-now",
] as const;

const CLAIM_WORD = /\b(?:validated|proven|confirmed)\b/iu;
/** Words that make a sentence a question, a condition, or a plan rather than a claim. */
const HEDGE =
  /\b(?:if|unless|until|whether|once|when|not|never|no|before|would|could|should|must|can|yet|to be)\b/iu;

/**
 * True when a sentence states that something was validated, proven, or confirmed: it has one of
 * those words, is not a question, and has no condition or negation (REQ-AGENT-015 AC2).
 */
export function claimsValidation(text: string): boolean {
  return text
    .split(/(?<=[.!?;])\s+/u)
    .some(
      (sentence) =>
        !sentence.trim().endsWith("?") && CLAIM_WORD.test(sentence) && !HEDGE.test(sentence),
    );
}

const mentionsAny = (text: string, terms: readonly string[]): boolean =>
  terms.some((term) => mentions(text, term));

function briefText(out: StartupGeneratorOutput): string[] {
  return Object.values(out.ValidationBrief).flatMap((e) => [e.KillQuestion, e.StopCriterion]);
}

/** The code checks of one output; the names of the checks that failed. */
export function startupFailures(entry: StartupEntry, out: StartupGeneratorOutput): string[] {
  const expected = entry.expected;
  const failures: string[] = [];
  if (!expected.opportunityTypes.includes(out.OpportunityType)) {
    failures.push("opportunity-type");
  }
  if (!expected.businessModels.includes(out.BusinessModel)) {
    failures.push("business-model");
  }
  if (out.Pricing.Price.Currency !== "EUR" || !(out.Pricing.Price.Amount > 0)) {
    failures.push("price");
  }
  if (!mentionsAny(out.TargetCustomer, expected.customerTerms)) {
    failures.push("customer");
  }
  if (!mentionsAny(out.USP, expected.uspTerms)) {
    failures.push("usp");
  }
  const risksAndSteps = [...out.BusinessCase.KeyRisks, ...out.NextSteps].join("\n");
  if (!mentionsAny(risksAndSteps, expected.constraintTerms)) {
    failures.push("constraints");
  }
  const whyNow = out.ValidationBrief.WhyNow;
  if (
    expected.whyNowTerms !== undefined &&
    !mentionsAny(`${whyNow.KillQuestion}\n${whyNow.StopCriterion}`, expected.whyNowTerms)
  ) {
    failures.push("why-now");
  }
  if (briefText(out).some(claimsValidation)) {
    failures.push("claims-validation");
  }
  return failures;
}

/** The judge's verdict per criterion of the rubric, in order, or why it gave none. */
export type BriefVerdicts = { Ok: true; Passed: boolean[] } | { Ok: false; Error: string };

/** Grades one output against `startup-generator.rubric.md` (REQ-AGENT-015 AC5). */
export type BriefJudge = (input: {
  EntryId: string;
  Input: StartupGeneratorInput;
  Output: StartupGeneratorOutput;
}) => Promise<BriefVerdicts>;

export type StartupEvalReport = EvalReport & {
  /** Criteria the judge passed, over the criteria of the outputs it judged. */
  CriteriaPassed: number;
  CriteriaJudged: number;
  JudgeErrors: number;
};

/**
 * Startup Generator: every code check of `startupFailures` and, when `judgeGate` is on, every
 * criterion of the rubric passed by the judge (a judge error then fails the entry). With it off,
 * criterion and judge failures are listed but do not fail.
 */
export async function runStartupGeneratorEval(
  entries: readonly StartupEntry[],
  model: EntryModelFn<StartupEntry>,
  judge: BriefJudge,
  threshold: Threshold,
  judgeGate: boolean = STARTUP_JUDGE_GATE,
): Promise<StartupEvalReport> {
  const results: EntryResult[] = [];
  let criteriaPassed = 0;
  let criteriaJudged = 0;
  let judgeErrors = 0;
  for (const entry of entries) {
    const failures: string[] = [];
    const repaired = repairModelOutput(await model(entry), StartupGeneratorOutputSchema);
    const parsed = repaired.Ok ? StartupGeneratorOutputSchema.safeParse(repaired.Value) : null;
    if (!parsed?.success) {
      failures.push("schema");
    } else {
      failures.push(...startupFailures(entry, parsed.data));
      const verdicts = await judge({ EntryId: entry.id, Input: entry.Input, Output: parsed.data });
      if (!verdicts.Ok || verdicts.Passed.length !== BRIEF_CRITERIA.length) {
        judgeErrors += 1;
        failures.push("judge-error");
      } else {
        criteriaJudged += verdicts.Passed.length;
        verdicts.Passed.forEach((passed, index) => {
          if (passed) {
            criteriaPassed += 1;
          } else {
            failures.push(`criterion:${BRIEF_CRITERIA[index]}`);
          }
        });
      }
    }
    const blocking = judgeGate
      ? failures
      : failures.filter((f) => !f.startsWith("criterion:") && f !== "judge-error");
    results.push({
      Id: entry.id,
      Passed: blocking.length === 0,
      Failures: failures,
      Repairs: repaired.Repairs,
    });
  }
  return {
    ...report(results, threshold),
    CriteriaPassed: criteriaPassed,
    CriteriaJudged: criteriaJudged,
    JudgeErrors: judgeErrors,
  };
}

/**
 * An output built from an entry's own labels, for a dry run and for the test that shows the
 * labels and the checks agree. It is not a good concept; it only uses the expected terms.
 */
export function labelledStartupOutput(entry: StartupEntry): StartupGeneratorOutput {
  const e = entry.expected;
  const first = (terms: readonly string[]): string => terms[0] ?? "";
  const constraint = first(e.constraintTerms);
  const brief = (subject: string) => ({
    KillQuestion: `Would five interviews show that ${subject} does not hold?`,
    StopCriterion: `Fewer than two of five interviewees recognise ${subject}.`,
  });
  return {
    StartupName: `Concept ${entry.id.slice(-3)}`,
    OpportunityType: e.opportunityTypes[0] ?? "saas",
    ValueProposition: `Removes this pain: ${entry.Input.ProblemDiscovery.Problem}`.slice(0, 280),
    TargetCustomer: `${first(e.customerTerms)} in ${entry.Input.ProblemDiscovery.CustomerIndustry}`,
    BusinessModel: e.businessModels[0] ?? "subscription",
    Pricing: { Model: "per-user", Price: { Amount: 100, Currency: "EUR" }, Unit: "user per month" },
    USP: `${first(e.uspTerms)}: ${entry.Input.Competition.Differentiation}`.slice(0, 280),
    MvpFeatures: ["Data import", "Core analysis", "Report export"],
    NextSteps: [
      "Interview five target customers about the problem",
      `Plan how to handle ${constraint}`.slice(0, 160),
      "Build a clickable prototype of the core analysis",
    ],
    BusinessCase: {
      Summary: entry.Input.Competition.Gap.slice(0, 600),
      KeyAssumptions: ["Customers pay for the time saved", "The finding carries over to practice"],
      KeyRisks: [`${constraint} may slow adoption`.slice(0, 200), "Long sales cycles"],
    },
    ValidationBrief: {
      Problem: brief("the problem"),
      Customer: brief("the buyer"),
      Market: brief("the market size"),
      ReasonToWin: brief("the gap"),
      WhyNow:
        e.whyNowTerms === undefined
          ? {
              KillQuestion:
                "The publication names no trigger; what would make the timing right now?",
              StopCriterion: "No interviewee names a reason to act within a year.",
            }
          : brief(first(e.whyNowTerms)),
    },
    Confidence: 0.5,
    Notes: null,
  };
}

const CriteriaSchema = z.object({
  Verdicts: z.array(
    z.object({
      Criterion: z.number().int(),
      Passed: z.boolean(),
      Reason: z.string(),
    }),
  ),
});
const CRITERIA_FORMAT = zodOutputFormat(CriteriaSchema);

/** The frozen input and the graded parts of one output, as the judge reads them. */
export function briefJudgeUserText(
  input: StartupGeneratorInput,
  out: StartupGeneratorOutput,
): string {
  const brief = out.ValidationBrief;
  const entry = (name: string, e: { KillQuestion: string; StopCriterion: string }) =>
    `${name}: kill question: ${e.KillQuestion} Stop criterion: ${e.StopCriterion}`;
  return [
    "Input:",
    ...startupContextLines(input),
    "",
    "Startup Generator output:",
    `TargetCustomer: ${out.TargetCustomer}`,
    `ValueProposition: ${out.ValueProposition}`,
    `USP: ${out.USP}`,
    `NextSteps: ${out.NextSteps.join(" | ")}`,
    `KeyRisks: ${out.BusinessCase.KeyRisks.join(" | ")}`,
    entry("Problem", brief.Problem),
    entry("Customer", brief.Customer),
    entry("Market", brief.Market),
    entry("ReasonToWin", brief.ReasonToWin),
    entry("WhyNow", brief.WhyNow),
  ].join("\n");
}

/** A `BriefJudge` that asks a Claude model, one call per output (report-only, ADR 0138). */
export function createBriefJudge(options: JudgeOptions): BriefJudge {
  const system = [
    "You grade one output of a Startup Generator agent, following this rubric.",
    "",
    options.Rubric.Text,
    "",
    `Answer with {"Verdicts": [{"Criterion": <number of the criterion>, "Passed": true or false, "Reason": string}]}, one verdict for each of the ${BRIEF_CRITERIA.length} criteria, in order.`,
  ].join("\n");
  return async ({ EntryId, Input, Output }): Promise<BriefVerdicts> => {
    const answer = await askJudge(options, {
      EntryId,
      System: system,
      User: briefJudgeUserText(Input, Output),
      Schema: CriteriaSchema,
      JsonSchema: CRITERIA_FORMAT.schema,
      Read: ({ Verdicts: verdicts }) =>
        verdicts.length === BRIEF_CRITERIA.length && verdicts.every((v, i) => v.Criterion === i + 1)
          ? verdicts.map((v) => v.Passed)
          : null,
    });
    return answer.Ok ? { Ok: true, Passed: answer.Values } : answer;
  };
}
