import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type AgentOutputView,
  type OpportunityDetailView,
  OpportunityDetailViewSchema,
} from "@roi/models";
import { parse } from "yaml";

/** The worked example of the KT documents as the detail route returns it (REQ-API-002). */

const STEPS: Readonly<Record<string, AgentOutputView["Step"]>> = {
  ResearchAnalyst: "research_analyst",
  ProblemDiscovery: "problem_discovery",
  MarketAnalysis: "market_analysis",
  Competition: "competition",
  Relevance: "relevance",
  StartupGenerator: "startup_generator",
};

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("the example is not a mapping");
  }
  return Object.fromEntries(Object.entries(value));
}

export function exampleDetail(): OpportunityDetailView {
  const example = record(
    parse(
      readFileSync(
        // A path, not a URL: the integration tests run in jsdom, whose URL Node's fs refuses.
        resolve(
          dirname(fileURLToPath(import.meta.url)),
          "../../../../docs/kt/examples/context-switching-opportunity.yaml",
        ),
        "utf8",
      ),
    ),
  );
  const publication = record(example.Publication);
  const agents = record(example.Agents);
  const outputs = Object.entries(agents).map(([agent, section]) => {
    const { Evidence = [], ...output } = record(section);
    return {
      Step: STEPS[agent],
      Agent: agent,
      Model: "@cf/example/model",
      PromptVersion: "1",
      Output: output,
      Evidence,
    };
  });
  return OpportunityDetailViewSchema.parse({
    Id: "opp_example",
    PipelineStatus: "complete",
    Publication: {
      Id: publication.Id,
      Title: publication.Title,
      Doi: publication.Doi,
      ArxivId: typeof publication.ArxivId === "string" ? publication.ArxivId : null,
      PublishedAt: publication.PublicationDate,
      InputMode: "full-text",
    },
    Candidate: example.Candidate,
    AgentOutputs: outputs,
    Score: example.Score,
    UpdatedAt: "2026-12-14T10:00:00.000Z",
    ScoreId: "score_example",
    Explanation: {
      ScientificNovelty: {
        Value: 60,
        Fields: [{ Step: "research_analyst", Field: "Novelty", Value: 60, Evidence: [{}] }],
      },
      MarketPotential: { Value: 76.1, Fields: [] },
      CompetitiveGap: { Value: 50, Fields: [] },
      TechnicalFeasibility: { Value: 80, Fields: [] },
      StrategicRelevance: { Value: 90, Fields: [] },
    },
    Readiness: {
      Levels: { Problem: "E2", Customer: "E1", Market: "E1", ReasonToWin: "E0", WhyNow: "E0" },
      Label: "assumed",
    },
    ValidationBriefNotice: "generated-text-no-evidence",
    Review: {
      State: "disputed",
      History: [
        {
          Id: "rev_1",
          ScoreId: "score_example",
          ScoreModelVersion: "1",
          State: "disputed",
          Reason: "The market is smaller than the estimate.",
          User: null,
          CreatedAt: "2026-12-14T11:00:00.000Z",
        },
      ],
    },
    Hidden: null,
    Decision: { Status: "undecided", History: [] },
  });
}
