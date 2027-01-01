import type { AbstractHighlight, AgentName, ReviewTargetKind } from "@roi/models";

/**
 * Pure helpers of the review pages. Source and model text is only ever split into strings that
 * React renders as text nodes; nothing here produces markup (REQ-NFR-013, ADR 0016).
 */

/**
 * Limits of REQ-REV-003 AC1, repeated here because the browser bundle imports only types from
 * `@roi/models` (a value import would bundle Zod). A unit test keeps them equal.
 */
export const NOTE_MAX = 500;
export const CORRECTED_MAX = 2000;

export const AGENT_LABELS: Record<AgentName, string> = {
  ResearchAnalyst: "Research Analyst",
  ProblemDiscovery: "Problem Discovery",
  MarketAnalysis: "Market Analysis",
  Competition: "Competition",
  Relevance: "Relevance",
  StartupGenerator: "Startup Generator",
};

/** A field name of a contract as words: `NoveltyRationale` becomes `Novelty rationale`. */
/** The step a target belongs to: the agent's name for agent output (REQ-REV-012). */
export function stepLabel(target: {
  TargetKind: ReviewTargetKind;
  Agent: AgentName | null;
}): string {
  if (target.TargetKind === "agent-output") {
    return AGENT_LABELS[target.Agent ?? "ResearchAnalyst"];
  }
  return target.TargetKind === "triage" ? "Triage" : "Extraction candidate";
}

export function fieldLabel(name: string): string {
  const words = name.replace(/([a-z\d])([A-Z])/gu, "$1 $2").replace(/[-_]/gu, " ");
  return (
    words.charAt(0).toUpperCase() +
    words.slice(1).replace(/\b[A-Z](?=[a-z])/gu, (c) => c.toLowerCase())
  );
}

export type Segment = { Text: string; CandidateIds: string[] };

/** The abstract cut at every highlight boundary; overlapping quotes share a segment. */
export function segmentAbstract(abstract: string, highlights: AbstractHighlight[]): Segment[] {
  const cuts = new Set<number>([0, abstract.length]);
  for (const highlight of highlights) {
    cuts.add(Math.max(0, Math.min(abstract.length, highlight.Start)));
    cuts.add(Math.max(0, Math.min(abstract.length, highlight.End)));
  }
  const points = [...cuts].sort((a, b) => a - b);
  const segments: Segment[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const start = points[i] as number;
    const end = points[i + 1] as number;
    if (start === end) continue;
    const ids = highlights
      .filter((h) => h.Start <= start && h.End >= end)
      .map((h) => h.CandidateId);
    segments.push({ Text: abstract.slice(start, end), CandidateIds: [...new Set(ids)] });
  }
  return segments;
}

/** The URL when it is `https`, else null, so only `https` targets become links (REQ-NFR-013). */
export function httpsOnly(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Same shapes as `acceptedDoi` / `acceptedArxivId` in `@roi/models`; the browser bundle cannot import values. */
const DOI_PATTERN = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;
const ARXIV_ID_PATTERN = /^\d{4}\.\d{4,5}$/;

export function doiUrl(doi: string | null): string | null {
  if (doi === null) return null;
  const normalized = doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/doi\.org\//, "");
  return DOI_PATTERN.test(normalized)
    ? httpsOnly(`https://doi.org/${encodeURI(normalized)}`)
    : null;
}

export function arxivUrl(arxivId: string | null): string | null {
  if (arxivId === null) return null;
  const stripped = arxivId
    .trim()
    .replace(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//i, "")
    .replace(/v\d+$/i, "");
  return ARXIV_ID_PATTERN.test(stripped)
    ? httpsOnly(`https://arxiv.org/abs/${encodeURIComponent(stripped)}`)
    : null;
}

export function percent(value: number | null): string {
  return value === null ? "–" : `${Math.round(value * 100)}%`;
}
