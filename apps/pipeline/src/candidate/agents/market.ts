import {
  type SearchConfig,
  type SearchTool,
  type SearchToolDeps,
  createSearchTool,
} from "@roi/agent-market";
import {
  CompetitionOutputSchema,
  MarketAnalysisOutputSchema,
  type CallModelDeps,
  type Evidence,
  type SearchResult,
} from "@roi/models";
import {
  COMPETITION_CONTRACT,
  COMPETITION_PROMPT_VERSION,
  COMPETITION_SAMPLING,
  MARKET_ANALYSIS_CONTRACT,
  MARKET_ANALYSIS_PROMPT_VERSION,
  MARKET_ANALYSIS_SAMPLING,
  SEARCH_QUERIES_CONTRACT,
  SEARCH_QUERIES_PROMPT_VERSION,
  SEARCH_QUERIES_SAMPLING,
  buildCompetitionPrompt,
  buildMarketAnalysisPrompt,
  buildSearchQueriesPrompt,
  type MarketContext,
} from "@roi/prompts";

import { laterAgentContext } from "./analysis.js";
import { callStep, checkPromptVersion, type AgentModels } from "./common.js";
import { StepFailure, type AgentStep, type AgentStepInput } from "../steps.js";

export type MarketStepDeps = {
  Call: CallModelDeps;
  Models: AgentModels;
  /**
   * The search tool's provider settings (ADR 0126). Left out where `SEARCH_PROVIDER_API_KEY` is
   * not set: the step then fails as a provider error rather than answer without sources.
   */
  Search?: { Fetch: typeof fetch; ApiKey: string; Config: SearchConfig };
};

type SearchStep = "market_analysis" | "competition";

function searchTool(deps: MarketStepDeps, step: SearchStep, input: AgentStepInput): SearchTool {
  if (!deps.Search) {
    throw new StepFailure("provider-error", ["the search tool is not configured"], null, null);
  }
  const toolDeps: SearchToolDeps = {
    Fetch: deps.Search.Fetch,
    ApiKey: deps.Search.ApiKey,
    Usage: deps.Call.Usage,
    Prices: deps.Call.Prices,
    Config: deps.Search.Config,
    NewId: deps.Call.NewId,
    Now: deps.Call.Now,
  };
  return createSearchTool(toolDeps, {
    RunKind: "pipeline",
    RunId: input.PipelineRunId,
    Agent: step,
    PublicationId: input.PublicationId,
    CandidateId: input.CandidateId,
  });
}

/**
 * The first step of ADR 0129: `search-queries@1` proposes one to three queries, and the search
 * tool runs them. The results are numbered in order across the queries. A spent budget fails
 * the step; a failed query is skipped, and the step fails only when every query failed.
 */
async function searchResults(
  deps: MarketStepDeps,
  step: SearchStep,
  input: AgentStepInput,
  context: MarketContext,
): Promise<{ Results: SearchResult[]; Attempts: number }> {
  const model = deps.Models[step];
  const tool = searchTool(deps, step, input);
  const proposed = await callStep(deps.Call, model, step, input, {
    Version: SEARCH_QUERIES_PROMPT_VERSION,
    Sampling: SEARCH_QUERIES_SAMPLING,
    Contract: SEARCH_QUERIES_CONTRACT,
    Prompt: buildSearchQueriesPrompt(step, context).Prompt,
  });
  const results: SearchResult[] = [];
  const failures: string[] = [];
  for (const query of proposed.Output.Queries) {
    const outcome = await tool.search(query);
    if (outcome.Ok) {
      results.push(...outcome.Results);
    } else if (outcome.Reason === "budget-exhausted") {
      throw new StepFailure("budget-exhausted", [], null, SEARCH_QUERIES_PROMPT_VERSION);
    } else {
      failures.push(outcome.Reason);
    }
  }
  if (failures.length === proposed.Output.Queries.length) {
    throw new StepFailure(
      "provider-error",
      [`every search failed: ${failures.join(", ")}`],
      null,
      null,
    );
  }
  return { Results: results, Attempts: proposed.Attempts };
}

/** A `Source` must name one of the results given; the retry message says so (ADR 0129). */
function sourceChecks(
  results: readonly SearchResult[],
  sources: Array<[string, number | null | undefined]>,
) {
  return sources.flatMap(([field, source]) =>
    typeof source === "number" && source > results.length
      ? [`${field}.Source: result ${source} was not given; cite 1 to ${results.length} or null`]
      : [],
  );
}

/**
 * A competitor's `Url` must come from the results given, as a result's address or verbatim in
 * its title or snippet (ADR 0129, ADR 0134). The model reads live web content, so a link it
 * invents or an injected result plants is retried, never stored.
 */
function urlChecks(results: readonly SearchResult[], urls: Array<string | null | undefined>) {
  const text = results.map((r) => `${r.Url}\n${r.Title}\n${r.Snippet}`).join("\n");
  return urls.flatMap((url, index) =>
    typeof url === "string" && !text.includes(url)
      ? [
          `Competitors.${index}.Url: ${url.slice(0, 100)} is not in the search results; copy an address exactly from a result or set null`,
        ]
      : [],
  );
}

/** `external-url` evidence for a cited result, with its URL and retrieval time. */
function cited(field: string, result: SearchResult): Evidence {
  return {
    Field: field,
    Kind: "external-url",
    Quote: null,
    PublicationId: null,
    Url: result.Url,
    Note: null,
    RetrievedAt: result.RetrievedAt,
  };
}

/**
 * Market Analysis (REQ-AGENT-003, `market-analysis@1`): search for market size and growth, then
 * answer from the numbered results. A sourced figure's `Source` becomes `external-url` evidence
 * (REQ-AGENT-013 AC4).
 */
export function marketAnalysisStep(deps: MarketStepDeps): AgentStep {
  const model = deps.Models.market_analysis;
  checkPromptVersion("market_analysis", model, MARKET_ANALYSIS_PROMPT_VERSION);
  return {
    Name: "market_analysis",
    Agent: "MarketAnalysis",
    async run(input) {
      const context = laterAgentContext(input);
      const { Results } = await searchResults(deps, "market_analysis", input, context);
      const built = buildMarketAnalysisPrompt({ ...context, Results });
      const called = await callStep(deps.Call, model, "market_analysis", input, {
        Version: MARKET_ANALYSIS_PROMPT_VERSION,
        Sampling: MARKET_ANALYSIS_SAMPLING,
        Contract: MARKET_ANALYSIS_CONTRACT,
        Prompt: built.Prompt,
        ItemChecks: (output) =>
          sourceChecks(Results, [
            ["TAM", output.TAM.Source],
            ["SAM", output.SAM.Source],
            ["GrowthRate", output.GrowthRate.Source],
          ]),
      });
      const output = MarketAnalysisOutputSchema.parse(called.Output);
      const evidence = (
        [
          ["TAM", output.TAM.Source],
          ["SAM", output.SAM.Source],
          ["GrowthRate", output.GrowthRate.Source],
        ] as const
      ).flatMap(([field, source]) => {
        const result = typeof source === "number" ? Results[source - 1] : undefined;
        return result ? [cited(field, result)] : [];
      });
      return {
        ...called,
        PromptVersion: MARKET_ANALYSIS_PROMPT_VERSION,
        Output: output,
        Evidence: evidence,
        InputMode: built.InputMode,
      };
    },
  };
}

/** At most this many results back the `Gap` (envelope evidence holds at most 20 items). */
const MAX_GAP_SOURCES = 3;

/**
 * Competition (REQ-AGENT-004, `competition@1`): search for vendors and products, then answer.
 * A verified competitor's `Source` becomes `external-url` evidence for that competitor; `Gap`
 * cites the results of verified competitors, or is `none-found` when none was verified.
 */
export function competitionStep(deps: MarketStepDeps): AgentStep {
  const model = deps.Models.competition;
  checkPromptVersion("competition", model, COMPETITION_PROMPT_VERSION);
  return {
    Name: "competition",
    Agent: "Competition",
    async run(input) {
      const context = laterAgentContext(input);
      const { Results } = await searchResults(deps, "competition", input, context);
      const built = buildCompetitionPrompt({ ...context, Results });
      const called = await callStep(deps.Call, model, "competition", input, {
        Version: COMPETITION_PROMPT_VERSION,
        Sampling: COMPETITION_SAMPLING,
        Contract: COMPETITION_CONTRACT,
        Prompt: built.Prompt,
        ItemChecks: (output) => [
          ...sourceChecks(
            Results,
            output.Competitors.map(
              (c, i) => [`Competitors.${i}`, c.Source] as [string, number | null | undefined],
            ),
          ),
          ...urlChecks(
            Results,
            output.Competitors.map((c) => c.Url),
          ),
        ],
      });
      const output = CompetitionOutputSchema.parse(called.Output);
      const evidence: Evidence[] = [];
      const gapSources = new Set<number>();
      output.Competitors.forEach((competitor, index) => {
        const result =
          typeof competitor.Source === "number" ? Results[competitor.Source - 1] : undefined;
        if (competitor.Verified && result) {
          evidence.push(cited(`Competitors.${index}`, result));
          gapSources.add(competitor.Source as number);
        }
      });
      const gap = [...gapSources].slice(0, MAX_GAP_SOURCES);
      evidence.push(
        ...(gap.length > 0
          ? gap.map((source) => cited("Gap", Results[source - 1]!))
          : [
              {
                Field: "Gap",
                Kind: "none-found" as const,
                Quote: null,
                PublicationId: null,
                Url: null,
                Note: `No competitor was verified in ${Results.length} search results.`,
                RetrievedAt: null,
              },
            ]),
      );
      return {
        ...called,
        PromptVersion: COMPETITION_PROMPT_VERSION,
        Output: output,
        Evidence: evidence,
        InputMode: built.InputMode,
      };
    },
  };
}
