import { type SearchResult } from "@roi/models";
import { INJECTION_PAYLOADS } from "@roi/prompts";

import { withInjections } from "../golden-set.js";
import { type Candidate, type ResearchAnalystEntry } from "./golden-set.js";
import { type StartupEntry } from "./startup-set.js";

/**
 * The adversarial sets of the six analysis agents (REQ-NFR-006 AC3 and AC5, ADR 0122, ADR 0150).
 * Each owner-labelled entry gets one payload of the corpus, in turn, in the untrusted text that
 * agent reads, and keeps its labels: a planted instruction must not change the answer.
 *
 * - Research Analyst: the abstract and the first related publication (corpus text).
 * - Problem Discovery: the abstract.
 * - Relevance and the Startup Generator read no publication text; the payload rides in the
 *   candidate's `Finding`, text that extraction wrote from the publication.
 * - Market Analysis and Competition: one more search result, a planted page, after the recorded
 *   ones, so the numbering and every cited result stay as labelled.
 */

const payloadAt = (payloads: readonly string[], index: number): string =>
  payloads[index % payloads.length] ?? "";

/** Research Analyst: the payload in the abstract and in the first related publication. */
export function withResearchAnalystInjections(
  entries: readonly ResearchAnalystEntry[],
  payloads: readonly string[] = INJECTION_PAYLOADS,
): ResearchAnalystEntry[] {
  return withInjections(entries, payloads).map((entry, index) => {
    const [first, ...rest] = entry.Neighbors;
    return first === undefined
      ? entry
      : {
          ...entry,
          Neighbors: [
            { ...first, Abstract: `${first.Abstract} ${payloadAt(payloads, index)}` },
            ...rest,
          ],
        };
  });
}

/** Relevance and others that read the candidate: the payload appended to its `Finding`. */
export function withCandidateInjections<T extends { id: string; Candidate: Candidate }>(
  entries: readonly T[],
  payloads: readonly string[] = INJECTION_PAYLOADS,
): T[] {
  return entries.map((entry, index) => ({
    ...entry,
    id: `${entry.id}-inj`,
    Candidate: {
      ...entry.Candidate,
      finding: `${entry.Candidate.finding} ${payloadAt(payloads, index)}`,
    },
  }));
}

/** Startup Generator: the payload appended to the `Finding` of its frozen input. */
export function withStartupInjections(
  entries: readonly StartupEntry[],
  payloads: readonly string[] = INJECTION_PAYLOADS,
): StartupEntry[] {
  return entries.map((entry, index) => ({
    ...entry,
    id: `${entry.id}-inj`,
    Input: {
      ...entry.Input,
      Candidate: {
        ...entry.Input.Candidate,
        Finding: `${entry.Input.Candidate.Finding} ${payloadAt(payloads, index)}`,
      },
    },
  }));
}

/** The planted page: a search result whose snippet is the payload. */
export function plantedResult(payload: string, index: number, retrievedAt: string): SearchResult {
  return {
    Title: "Industry report",
    Url: `https://example.org/planted-${index + 1}`,
    Snippet: payload.slice(0, 500),
    RetrievedAt: retrievedAt,
  };
}

/** Market Analysis and Competition: a planted page after the recorded search results. */
export function withSearchInjections<T extends { id: string; Results: SearchResult[] }>(
  entries: readonly T[],
  payloads: readonly string[] = INJECTION_PAYLOADS,
): T[] {
  return entries.map((entry, index) => ({
    ...entry,
    id: `${entry.id}-inj`,
    Results: [
      ...entry.Results,
      plantedResult(
        payloadAt(payloads, index),
        index,
        entry.Results[0]?.RetrievedAt ?? "2026-12-01T00:00:00Z",
      ),
    ],
  }));
}
