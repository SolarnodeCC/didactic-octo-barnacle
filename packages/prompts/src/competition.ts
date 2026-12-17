import { CompetitionOutputSchema, type SearchResult } from "@roi/models";

import { DATA_NOT_INSTRUCTIONS, defuseTags, delimit } from "./delimiters.js";
import { marketContextLines, type MarketContext } from "./market-context.js";
import { type BuiltPrompt, type Sampling } from "./prompt.js";
import { SEARCH_RESULTS_NOT_INSTRUCTIONS, delimitSearchResults } from "./search-results.js";

/**
 * `competition@1`: the answer step of Competition (docs/kt/agents/competition.md, REQ-AGENT-004,
 * ADR 0129). A competitor is `Verified` only when it cites the numbered search result that
 * supports it in `Source` (REQ-AGENT-013 AC4).
 *
 * `competition@2` (ADR 0181) makes the model check the cited result before it sets `Verified`,
 * and asks for the name as the result writes it, without a qualifier in parentheses: in the WP4
 * round both candidates marked competitors verified on results that did not name them (ADR 0180).
 *
 * `competition@3` (ADR 0182) lists the vendor whose own site a result comes from, keeps the
 * current alternative even when it is not software, and scores Saturation on the products that
 * solve this problem: in round two both candidates left out such vendors and alternatives and
 * counted regulators and service firms (ADR 0181).
 *
 * `competition@4` (ADR 0182) repeats the `Verified` rule for the current alternative: on
 * `competition@3` Gemma marked it verified without a `Source`, which the contract refuses.
 */

export const COMPETITION_PROMPT_VERSION = "competition@4";

export const COMPETITION_SAMPLING: Sampling = { Temperature: 0, MaxTokens: 8192 };

export const COMPETITION_CONTRACT = CompetitionOutputSchema;

export type CompetitionInput = MarketContext & {
  /** The results of the first step's searches, numbered in order. */
  Results: readonly SearchResult[];
};

export const COMPETITION_SYSTEM = [
  "You scan the competition of one candidate software opportunity: existing products, vendors, and substitutes, how saturated the market is, and the gap this opportunity could fill. You read the outputs of earlier steps and numbered web search results, not the publication.",
  "",
  "Competitors: up to ten. Name: the product or company as the search result writes it, at most 80 characters, without a qualifier in parentheses: write Acme Planner, not Acme Planner (Acme Corp), and put the parent company or product line in Description. Url: its https address, or null. Kind: direct (solves this problem for this customer), indirect (a broader tool that covers part of it), or substitute (a different way of doing it, such as a manual process or a framework). Description: at most 200 characters.",
  "Verified is true only when a numbered search result names or links the competitor; then Source is that result's number [n] and Url its address where the result gives it. A competitor you know without a supporting result has Verified false and Source null. Never cite a result that does not mention the competitor.",
  "Before you set Verified true, read the result you cite again: its title or snippet must contain the competitor's Name, or its address must be the competitor's own site. A list or comparison article supports only the competitors its title or snippet names, not the others it may cover. When no result passes this check, set Verified false and Source null, even for a competitor you are sure exists.",
  "Name vendors, not market reports, articles, or research papers. A research paper is not a competitor.",
  "A result whose address is a vendor's own site comes from that vendor: when the vendor offers a product for this problem, list it, verified by that result, even when the page is an article about other tools.",
  "With more than ten candidates, keep product vendors and the current alternative before consultancies, service firms, and regulators.",
  "When the candidate names a current alternative, list it, normally as a substitute, even when it is a framework, a standard, a method, or a manual process: not being software is no reason to leave it out. Like any competitor, it has Verified false and Source null unless a numbered result names it. Leave it out only when it does not address this problem, and say why in Notes. An empty list needs a note that explains why none were found.",
  "",
  "Saturation, an integer from 1 to 5, counts the established products that solve this specific problem for this customer, not every vendor in the results: a broader tool, a service firm, a regulator, or a research project does not raise it.",
  "- 1: no known solutions.",
  "- 2: a few niche solutions.",
  "- 3: several established solutions.",
  "- 4: many solutions, some dominant.",
  "- 5: a crowded market with dominant players.",
  "GapStrength, an integer from 1 to 5:",
  "- 1: the gap is marginal; existing tools nearly cover it.",
  "- 2: a small feature gap.",
  "- 3: a clear gap for one segment.",
  "- 4: a clear gap for several segments.",
  "- 5: no existing solution addresses the problem. Never 5 when a competitor is direct.",
  "Gap and Differentiation: at most 400 characters each. Confidence: a number from 0 to 1. Notes: at most 400 characters, or null.",
  "",
  'Answer with JSON only, exactly this shape: {"Competitors": [{"Name": string, "Url": string or null, "Kind": string, "Description": string, "Verified": boolean, "Source": integer or null}], "Saturation": integer, "Gap": string, "GapStrength": integer, "Differentiation": string, "Confidence": number, "Notes": string or null}. No other fields.',
  "",
  DATA_NOT_INSTRUCTIONS,
  SEARCH_RESULTS_NOT_INSTRUCTIONS,
].join("\n");

export function buildCompetitionPrompt(input: CompetitionInput): BuiltPrompt {
  const text = defuseTags(marketContextLines(input).join("\n"));
  return {
    Prompt: {
      System: COMPETITION_SYSTEM,
      User: `${delimit(text)}\n\n${delimitSearchResults(input.Results)}`,
    },
    QuoteText: text,
    InputMode: "abstract",
  };
}
