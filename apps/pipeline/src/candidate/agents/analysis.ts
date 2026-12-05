import {
  ProblemDiscoveryOutputSchema,
  ResearchAnalystOutputSchema,
  type CallModelDeps,
  type Evidence,
} from "@roi/models";
import {
  PROBLEM_DISCOVERY_CONTRACT,
  PROBLEM_DISCOVERY_PROMPT_VERSION,
  PROBLEM_DISCOVERY_SAMPLING,
  RELEVANCE_CONTRACT,
  RELEVANCE_PROMPT_VERSION,
  RELEVANCE_SAMPLING,
  RESEARCH_ANALYST_CONTRACT,
  RESEARCH_ANALYST_PROMPT_VERSION,
  RESEARCH_ANALYST_SAMPLING,
  buildProblemDiscoveryPrompt,
  buildRelevancePrompt,
  buildResearchAnalystPrompt,
  type RelatedPublication,
} from "@roi/prompts";

import {
  callStep,
  checkPromptVersion,
  loadPublicationText,
  previous,
  type AgentModels,
} from "./common.js";
import { StepFailure, type AgentStep, type AgentStepInput } from "../steps.js";
import { type SqlDatabase } from "../../store/sql.js";

/** The ten nearest publications of REQ-PROC-003; the publication itself is never one of them. */
export const MAX_RELATED = 10;

/**
 * Semantic search for the Research Analyst's neighbours (REQ-PROC-003): publication IDs, best
 * first, or the reason the search failed. The Worker passes `searchCurrentIndex`.
 */
export type NeighbourSearch = (
  query: string,
  topK: number,
  runId: string,
) => Promise<
  | { Ok: true; Hits: Array<{ PublicationId: string }> }
  | { Ok: false; Reason: "budget-exhausted" | "invalid-output" | "provider-error" }
>;

export type AnalysisStepDeps = {
  Db: SqlDatabase;
  Call: CallModelDeps;
  Models: AgentModels;
  /** Left out where no embedding index is bound: the agent then compares against none. */
  Neighbours?: NeighbourSearch;
};

async function relatedPublications(
  deps: AnalysisStepDeps,
  input: AgentStepInput,
  query: string,
): Promise<RelatedPublication[]> {
  if (!deps.Neighbours) {
    return [];
  }
  const found = await deps.Neighbours(query, MAX_RELATED + 1, input.PipelineRunId);
  if (!found.Ok) {
    // A failed embedding is the provider's fault, not the Research Analyst's answer: it is
    // transient, never a content failure that waits for a prompt change.
    throw new StepFailure(
      found.Reason === "budget-exhausted" ? "budget-exhausted" : "provider-error",
      [`the neighbour search failed (${found.Reason})`],
      null,
      null,
    );
  }
  const ids = found.Hits.map((hit) => hit.PublicationId)
    .filter((id) => id !== input.PublicationId)
    .slice(0, MAX_RELATED);
  if (ids.length === 0) {
    return [];
  }
  // One bound parameter holds the IDs as JSON, so the statement text never changes with them.
  const { results } = await deps.Db.prepare(
    `SELECT id, title, abstract, published_at FROM publication
     WHERE id IN (SELECT value FROM json_each(?))`,
  )
    .bind(JSON.stringify(ids))
    .all<{ id: string; title: string; abstract: string | null; published_at: string | null }>();
  const byId = new Map(results.map((row) => [row.id, row]));
  // Best first, as the search returned them; an ID without a stored row is skipped.
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row
      ? [
          {
            Id: row.id,
            Title: row.title,
            Abstract: row.abstract ?? "",
            Published: row.published_at?.slice(0, 10) ?? "unknown",
          },
        ]
      : [];
  });
}

/**
 * Research Analyst (REQ-AGENT-001, `research-analyst@3`): the title, abstract, finding,
 * customer, and the ten nearest publications. `RelatedPublicationIds` must name publications it
 * received; they become `related-publication` evidence for `Novelty`, or a `none-found` item
 * when the list is empty (docs/kt/agents/research-analyst.md).
 */
export function researchAnalystStep(deps: AnalysisStepDeps): AgentStep {
  const model = deps.Models.research_analyst;
  checkPromptVersion("research_analyst", model, RESEARCH_ANALYST_PROMPT_VERSION);
  return {
    Name: "research_analyst",
    Agent: "ResearchAnalyst",
    async run(input) {
      const text = await loadPublicationText(deps.Db, input.PublicationId);
      const related = await relatedPublications(
        deps,
        input,
        text.Abstract.trim() === "" ? text.Title : `${text.Title}\n\n${text.Abstract}`,
      );
      const given = new Set(related.map((item) => item.Id));
      const built = buildResearchAnalystPrompt({
        Title: text.Title,
        Abstract: text.Abstract,
        Finding: input.Candidate.Finding,
        Customer: input.Candidate.Customer,
        Related: related,
      });
      const called = await callStep(deps.Call, model, "research_analyst", input, {
        Version: RESEARCH_ANALYST_PROMPT_VERSION,
        Sampling: RESEARCH_ANALYST_SAMPLING,
        Contract: RESEARCH_ANALYST_CONTRACT,
        Prompt: built.Prompt,
        ItemChecks: (output) =>
          output.RelatedPublicationIds.flatMap((id, index) =>
            given.has(id)
              ? []
              : [
                  `RelatedPublicationIds.${index}: ${id} is not one of the related publications given; copy an ID exactly or leave it out`,
                ],
          ),
      });
      const output = ResearchAnalystOutputSchema.parse(called.Output);
      const ids = [...new Set(output.RelatedPublicationIds)];
      const evidence: Evidence[] =
        ids.length > 0
          ? ids.map((id) => ({
              Field: "Novelty",
              Kind: "related-publication",
              Quote: null,
              PublicationId: id,
              Url: null,
              Note: null,
              RetrievedAt: null,
            }))
          : [
              {
                Field: "Novelty",
                Kind: "none-found",
                Quote: null,
                PublicationId: null,
                Url: null,
                Note:
                  related.length === 0
                    ? "No related publication was found in the corpus."
                    : `None of the ${related.length} nearest publications was comparable.`,
                RetrievedAt: null,
              },
            ];
      return {
        ...called,
        PromptVersion: RESEARCH_ANALYST_PROMPT_VERSION,
        Output: output,
        Evidence: evidence,
        InputMode: built.InputMode,
      };
    },
  };
}

/**
 * Problem Discovery (REQ-AGENT-002, `problem-discovery@1`): the title, abstract, candidate with
 * its quotes, and the Research Analyst output. `Problem` cites the candidate's evidence quote,
 * which the extraction step already checked against the publication (REQ-AGENT-008).
 */
export function problemDiscoveryStep(deps: AnalysisStepDeps): AgentStep {
  const model = deps.Models.problem_discovery;
  checkPromptVersion("problem_discovery", model, PROBLEM_DISCOVERY_PROMPT_VERSION);
  return {
    Name: "problem_discovery",
    Agent: "ProblemDiscovery",
    async run(input) {
      const analyst = previous(input, "research_analyst", ResearchAnalystOutputSchema);
      const text = await loadPublicationText(deps.Db, input.PublicationId);
      const c = input.Candidate;
      const built = buildProblemDiscoveryPrompt({
        Title: text.Title,
        Abstract: text.Abstract,
        Candidate: {
          Finding: c.Finding,
          EvidenceQuote: c.EvidenceQuote,
          Customer: c.Customer,
          CustomerQuote: c.CustomerQuote,
          WhyNow: c.WhyNow,
          CurrentAlternative: c.CurrentAlternative,
        },
        ResearchAnalyst: {
          Novelty: analyst.Novelty,
          Maturity: analyst.Maturity,
          Industry: analyst.Industry,
          Technology: analyst.Technology,
        },
      });
      const called = await callStep(deps.Call, model, "problem_discovery", input, {
        Version: PROBLEM_DISCOVERY_PROMPT_VERSION,
        Sampling: PROBLEM_DISCOVERY_SAMPLING,
        Contract: PROBLEM_DISCOVERY_CONTRACT,
        Prompt: built.Prompt,
      });
      return {
        ...called,
        PromptVersion: PROBLEM_DISCOVERY_PROMPT_VERSION,
        Output: ProblemDiscoveryOutputSchema.parse(called.Output),
        Evidence: [
          {
            Field: "Problem",
            Kind: "publication-quote",
            Quote: c.EvidenceQuote.slice(0, 500),
            PublicationId: input.PublicationId,
            Url: null,
            Note: null,
            RetrievedAt: null,
          },
        ],
        InputMode: built.InputMode,
      };
    },
  };
}

/** The candidate, Research Analyst, and Problem Discovery context of the later agents. */
export function laterAgentContext(input: AgentStepInput) {
  const analyst = previous(input, "research_analyst", ResearchAnalystOutputSchema);
  const problem = previous(input, "problem_discovery", ProblemDiscoveryOutputSchema);
  const c = input.Candidate;
  return {
    Candidate: {
      Finding: c.Finding,
      Customer: c.Customer,
      WhyNow: c.WhyNow,
      WhyNowQuote: c.WhyNowQuote,
      CurrentAlternative: c.CurrentAlternative,
      AlternativeQuote: c.AlternativeQuote,
    },
    ResearchAnalyst: {
      Maturity: analyst.Maturity,
      Industry: analyst.Industry,
      Technology: analyst.Technology,
    },
    ProblemDiscovery: {
      Problem: problem.Problem,
      CustomerIndustry: problem.Customer.Industry,
      PainLevel: String(problem.PainLevel),
    },
  };
}

/**
 * Relevance (REQ-AGENT-006, `relevance@5`): the candidate, the Research Analyst and Problem
 * Discovery outputs, no publication text. Its judgment fields need no evidence
 * (docs/kt/agents/relevance.md).
 */
export function relevanceStep(deps: AnalysisStepDeps): AgentStep {
  const model = deps.Models.relevance;
  checkPromptVersion("relevance", model, RELEVANCE_PROMPT_VERSION);
  return {
    Name: "relevance",
    Agent: "Relevance",
    async run(input) {
      const built = buildRelevancePrompt(laterAgentContext(input));
      const called = await callStep(deps.Call, model, "relevance", input, {
        Version: RELEVANCE_PROMPT_VERSION,
        Sampling: RELEVANCE_SAMPLING,
        Contract: RELEVANCE_CONTRACT,
        Prompt: built.Prompt,
      });
      return {
        ...called,
        PromptVersion: RELEVANCE_PROMPT_VERSION,
        Evidence: [],
        InputMode: built.InputMode,
      };
    },
  };
}
