import { SearchQuerySchema } from "@roi/models";
import { z } from "zod";

import { DATA_NOT_INSTRUCTIONS, defuseTags, delimit } from "./delimiters.js";
import { marketContextLines, type MarketContext } from "./market-context.js";
import { type BuiltPrompt, type Sampling } from "./prompt.js";

/**
 * `search-queries@1`: the first step of Market Analysis and Competition (ADR 0129). The model
 * proposes web search queries; the Worker runs them through the search tool, within
 * `search.max_calls_per_agent_run` (REQ-AGENT-013 AC1, AC2). The second step answers from the
 * delimited results.
 */

export const SEARCH_QUERIES_PROMPT_VERSION = "search-queries@1";

export const SEARCH_QUERIES_SAMPLING: Sampling = { Temperature: 0, MaxTokens: 2048 };

/** The most queries the first step may propose; at most `search.max_calls_per_agent_run`. */
export const MAX_PROPOSED_QUERIES = 3;

export const SEARCH_QUERIES_CONTRACT = z
  .object({ Queries: z.array(SearchQuerySchema).min(1).max(MAX_PROPOSED_QUERIES) })
  .strict();
export type SearchQueriesOutput = z.infer<typeof SEARCH_QUERIES_CONTRACT>;

export type SearchPurpose = "market_analysis" | "competition";

const PURPOSE: Record<SearchPurpose, string[]> = {
  market_analysis: [
    "The searches serve a market estimate: the size (TAM and SAM) and the yearly growth of the market for software that solves this problem.",
    "Ask for market size and growth figures of the closest software segment, for example '<segment> software market size' or '<segment> market CAGR'.",
  ],
  competition: [
    "The searches serve a competitor scan: existing products, vendors, and substitutes that already address this problem for this customer.",
    "Ask for vendors and products, for example '<problem> software vendors' or '<customer> <task> tool'. When a current alternative is named, one query may look for it.",
  ],
};

export function searchQueriesSystem(purpose: SearchPurpose): string {
  return [
    "You plan web searches for one candidate software opportunity. A later step answers from the search results; you only write the queries.",
    "",
    ...PURPOSE[purpose],
    "",
    `Write one to ${MAX_PROPOSED_QUERIES} queries, each 3 to 300 characters, in English, as a person would type them into a search engine. No quotes, operators, or site filters. Do not repeat a query.`,
    "",
    'Answer with JSON only, exactly this shape: {"Queries": [string]}. No other fields.',
    "",
    DATA_NOT_INSTRUCTIONS,
  ].join("\n");
}

export function buildSearchQueriesPrompt(
  purpose: SearchPurpose,
  context: MarketContext,
): BuiltPrompt {
  const text = defuseTags(marketContextLines(context).join("\n"));
  return {
    Prompt: { System: searchQueriesSystem(purpose), User: delimit(text) },
    QuoteText: text,
    InputMode: "abstract",
  };
}
