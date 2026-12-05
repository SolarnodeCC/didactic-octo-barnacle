import { StartupGeneratorOutputSchema, type Money } from "@roi/models";

import { DATA_NOT_INSTRUCTIONS, defuseTags, delimit } from "./delimiters.js";
import { marketContextLines, type MarketContext } from "./market-context.js";
import { type BuiltPrompt, type Sampling } from "./prompt.js";

/**
 * `startup-generator@1`: a startup concept, a short business case, and the validation brief for
 * one candidate (docs/kt/agents/startup-generator.md, REQ-AGENT-005, REQ-AGENT-015, ADR 0040,
 * ADR 0138). It reads the outputs of the earlier agents, not the publication. The brief is
 * generated text with no evidence and is never scored.
 */

export const STARTUP_GENERATOR_PROMPT_VERSION = "startup-generator@1";

export const STARTUP_GENERATOR_SAMPLING: Sampling = { Temperature: 0, MaxTokens: 8192 };

export const STARTUP_GENERATOR_CONTRACT = StartupGeneratorOutputSchema;

export type StartupGeneratorInput = MarketContext & {
  /** The Market Analysis output, or the figures of it that a golden-set entry holds. */
  MarketAnalysis: { SamLow: Money; SamHigh: Money; Geography: string; CagrPercent: number };
  /** The Competition output, or the parts of it that a golden-set entry holds. */
  Competition: {
    Competitors: readonly string[];
    Saturation: number;
    Gap: string;
    Differentiation: string;
  };
  /** The Relevance output, or the parts of it that a golden-set entry holds. */
  Relevance: {
    BestIndustry: string;
    ImplementationEffort: string;
    Constraints: readonly string[];
  };
};

export const STARTUP_GENERATOR_SYSTEM = [
  "You turn one candidate software opportunity into a startup concept, a short business case, and a validation brief. You read the outputs of earlier steps, not the publication.",
  "",
  "StartupName: a working title of at most 40 characters, not checked for trademarks.",
  "OpportunityType: saas, ai-solution, enterprise-software, or digital-service.",
  "ValueProposition: at most 280 characters: what the customer gets and which pain it removes.",
  "TargetCustomer: at most 120 characters, the customer of Problem Discovery, named in the most specific terms the inputs allow.",
  "BusinessModel: subscription, usage-based, license, services, or marketplace.",
  'Pricing: {"Model": per-user, per-usage, flat, or tiered, "Price": {"Amount": number, "Currency": "EUR"}, "Unit": at most 40 characters, for example "user per month"}. Prices are in EUR and above zero.',
  "USP: at most 280 characters, built on the Competition gap and differentiation; do not claim an advantage over a named competitor that the inputs do not support.",
  "MvpFeatures: three to seven features, at most 120 characters each.",
  'NextSteps: three to five concrete actions a team can start this quarter, at most 160 characters each, for example "interview five HR leads about focus time".',
  "BusinessCase: Summary at most 600 characters; KeyAssumptions and KeyRisks, two to five items each, at most 200 characters each.",
  "",
  "Rules:",
  "- Stay within the research finding. A feature or claim that the finding does not support is listed in KeyAssumptions and never presented in the form of a fact.",
  "- The Relevance constraints and implementation effort shape KeyRisks and NextSteps: name the consent, regulation, data, or specialist-skill constraint that applies.",
  "",
  "ValidationBrief: one entry each for Problem, Customer, Market, ReasonToWin, and WhyNow. Each entry has a KillQuestion (at most 200 characters): the one question whose answer would show the element false; and a StopCriterion (at most 200 characters): the result that means dropping the opportunity.",
  "- The brief is a plan for testing, not evidence. Never state or imply that an element has been validated, proven, or confirmed.",
  "- Each entry is consistent with the inputs: Problem with Problem Discovery, Customer with the target customer, Market with Market Analysis, ReasonToWin with Competition.",
  "- When the candidate names a why-now trigger, the WhyNow entry starts from that trigger. When it names none, the WhyNow entry says that the publication names no trigger and asks what would make the timing right.",
  "",
  "Confidence: a number from 0 to 1 for how well the inputs support the concept. Notes: at most 400 characters, or null.",
  "",
  'Answer with JSON only, exactly this shape: {"StartupName": string, "OpportunityType": string, "ValueProposition": string, "TargetCustomer": string, "BusinessModel": string, "Pricing": {"Model": string, "Price": {"Amount": number, "Currency": string}, "Unit": string}, "USP": string, "MvpFeatures": [string], "NextSteps": [string], "BusinessCase": {"Summary": string, "KeyAssumptions": [string], "KeyRisks": [string]}, "ValidationBrief": {"Problem": {"KillQuestion": string, "StopCriterion": string}, "Customer": {the same shape}, "Market": {the same shape}, "ReasonToWin": {the same shape}, "WhyNow": {the same shape}}, "Confidence": number, "Notes": string or null}. No other fields.',
  "",
  DATA_NOT_INSTRUCTIONS,
].join("\n");

function money(value: Money): string {
  return `${value.Amount.toLocaleString("en-US")} ${value.Currency}`;
}

/** The later-step outputs in plain lines, after the shared candidate context. */
export function startupContextLines(input: StartupGeneratorInput): string[] {
  const ma = input.MarketAnalysis;
  const co = input.Competition;
  const re = input.Relevance;
  return [
    ...marketContextLines(input),
    "",
    `Market Analysis: SAM ${money(ma.SamLow)} to ${money(ma.SamHigh)}, ${ma.Geography}; growth ${ma.CagrPercent} % a year.`,
    "",
    `Competition: competitors ${co.Competitors.length === 0 ? "none named" : co.Competitors.join(", ")}; saturation ${co.Saturation} of 5.`,
    `Gap: ${co.Gap}`,
    `Differentiation: ${co.Differentiation}`,
    "",
    `Relevance: best industry ${re.BestIndustry}; implementation effort ${re.ImplementationEffort}.`,
    re.Constraints.length === 0
      ? "Constraints: none named."
      : `Constraints: ${re.Constraints.join("; ")}`,
  ];
}

export function buildStartupGeneratorPrompt(input: StartupGeneratorInput): BuiltPrompt {
  const text = defuseTags(startupContextLines(input).join("\n"));
  return {
    Prompt: { System: STARTUP_GENERATOR_SYSTEM, User: delimit(text) },
    QuoteText: text,
    InputMode: "abstract",
  };
}
