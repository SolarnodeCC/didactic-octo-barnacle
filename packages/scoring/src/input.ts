import type { AgentStepName, Evidence, ExtractionCandidate } from "@roi/models";

/**
 * What the scoring engine reads for one opportunity: the extraction candidate, the stored agent
 * outputs, and their evidence, as `pipeline_step`, `agent_output`, and `evidence` hold them. The
 * outputs are parsed against their contracts here, so a stored output that no longer matches
 * counts as missing (REQ-SCORE-005).
 */
export type ScoringInput = {
  Candidate: ExtractionCandidate | null;
  Outputs: Partial<Record<AgentStepName, unknown>>;
  Evidence: Partial<Record<AgentStepName, readonly Evidence[]>>;
};

/** The evidence of one step for a field and its sub-fields (`Competitors` covers `Competitors.0`). */
export function evidenceFor(input: ScoringInput, step: AgentStepName, field: string): Evidence[] {
  return (input.Evidence[step] ?? []).filter(
    (item) => item.Field === field || item.Field.startsWith(`${field}.`),
  );
}
