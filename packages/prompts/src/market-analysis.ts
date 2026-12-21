import { MarketAnalysisOutputSchema, type SearchResult } from "@roi/models";

import { DATA_NOT_INSTRUCTIONS, defuseTags, delimit } from "./delimiters.js";
import { marketContextLines, type MarketContext } from "./market-context.js";
import { type BuiltPrompt, type Sampling } from "./prompt.js";
import { SEARCH_RESULTS_NOT_INSTRUCTIONS, delimitSearchResults } from "./search-results.js";

/**
 * `market-analysis@1`: the answer step of Market Analysis (docs/kt/agents/market-analysis.md,
 * REQ-AGENT-003, ADR 0129). TAM, SAM, and growth as ranges, each `sourced` only when it cites a
 * numbered search result in `Source` (REQ-AGENT-013 AC4). The default currency is EUR and the
 * default geography the EU (OQ-011).
 *
 * `market-analysis@2` (ADR 0184) states that `Amount` is in whole currency units: in the WP4
 * round both candidates sometimes answered in millions (ADR 0183).
 */

export const MARKET_ANALYSIS_PROMPT_VERSION = "market-analysis@2";

export const MARKET_ANALYSIS_SAMPLING: Sampling = { Temperature: 0, MaxTokens: 8192 };

export const MARKET_ANALYSIS_CONTRACT = MarketAnalysisOutputSchema;

export type MarketAnalysisInput = MarketContext & {
  /** The results of the first step's searches, numbered in order. */
  Results: readonly SearchResult[];
};

export const MARKET_ANALYSIS_SYSTEM = [
  "You estimate the market for one candidate software opportunity: the total addressable market (TAM), the serviceable addressable market (SAM), and the yearly growth. You read the outputs of earlier steps and numbered web search results, not the publication.",
  "",
  "TAM: the yearly spend on software of the closest segment that solves this kind of problem. SAM: the part of the TAM this product could serve, for its named customer and geography. SAM is never larger than TAM.",
  "Each figure is a range: Low and High, each an object {Amount, Currency}, with High at least Low and the same currency. Amount is in whole currency units, never in thousands or millions: EUR 25 million is 25000000, not 25. Year: the year the figure applies to. Geography: where it applies, at most 60 characters.",
  "Use EUR and the EU by default. Convert a USD figure at about 1.1 USD per EUR, and narrow a global figure to the EU (about a quarter to a third of a global software market) unless the customer is outside the EU; then name that country or region. Use global only when no narrower figure makes sense, and say so in Notes.",
  "GrowthRate: CagrPercent, a number from -50 to 100, for a Period such as 2026-2031.",
  "",
  "Sources. Basis is sourced only when a numbered search result states the figure or the figure it was derived from; then Source is that result's number [n]. Otherwise Basis is estimated and Source is null. Never cite a result that does not support the figure, and never invent a source.",
  "Search results are often market reports with different scopes. Prefer the segment closest to the problem, and explain in Assumptions how you narrowed a broad figure to the SAM.",
  "Method: top-down (from a market figure down to the segment) or bottom-up (customers times price). Assumptions: one to five short items, at most 200 characters each.",
  "Confidence: a number from 0 to 1; at most 0.5 when no figure is sourced. Notes: at most 400 characters, or null.",
  "",
  'Answer with JSON only, exactly this shape: {"TAM": {"Low": {"Amount": number, "Currency": string}, "High": {"Amount": number, "Currency": string}, "Year": integer, "Geography": string, "Basis": string, "Source": integer or null}, "SAM": {the same shape}, "GrowthRate": {"CagrPercent": number, "Period": string, "Basis": string, "Source": integer or null}, "Method": string, "Assumptions": [string], "Confidence": number, "Notes": string or null}. No other fields.',
  "",
  DATA_NOT_INSTRUCTIONS,
  SEARCH_RESULTS_NOT_INSTRUCTIONS,
].join("\n");

export function buildMarketAnalysisPrompt(input: MarketAnalysisInput): BuiltPrompt {
  const text = defuseTags(marketContextLines(input).join("\n"));
  return {
    Prompt: {
      System: MARKET_ANALYSIS_SYSTEM,
      User: `${delimit(text)}\n\n${delimitSearchResults(input.Results)}`,
    },
    QuoteText: text,
    InputMode: "abstract",
  };
}
