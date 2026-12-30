import { type AgentName, type CallModelDeps, type ModelConfig } from "@roi/models";

/** A reviewable output, named the way `output_judgement` and `review_case` do (ADR 0209). */
export type JudgeTarget = {
  Kind: "triage" | "candidate" | "agent-output";
  Id: string;
  PublicationId: string;
  Agent: AgentName | null;
};

/** Settings of the live judge and the daily review cases (REQ-REV-013, REQ-REV-014). */
export type JudgeSettings = {
  /** `callModel` dependencies, with the judge's own usage store. */
  Call: CallModelDeps;
  Model: ModelConfig;
  /** `judge.sample_triage`, `judge.sample_candidates`, `judge.sample_runs`. */
  SampleTriage: number;
  SampleCandidates: number;
  SampleRuns: number;
  /** `judge.calls_per_trigger`: outputs judged per recovery trigger. */
  CallsPerTrigger: number;
  /** `review.daily_cases`: cases a day, one of them random. */
  DailyCases: number;
  /** `extraction.full_text_max_chars`: the judge reads the text the extraction read. */
  FullTextMaxChars: number;
};

/** The step a target belongs to, for spreading cases over the steps. */
export function targetStep(target: Pick<JudgeTarget, "Kind" | "Agent">): string {
  return target.Agent ?? target.Kind;
}

/** One text key per target. */
export function targetKey(target: Pick<JudgeTarget, "Kind" | "Id">): string {
  return `${target.Kind}:${target.Id}`;
}
