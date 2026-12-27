import {
  type OpportunitySearchItem,
  type OpportunitySearchResponse,
  type SearchOpportunitiesQuery,
} from "@roi/models";
import { type SearchResult } from "@roi/vector-store";
import { z } from "zod";

import { type OrgScope } from "../auth/scoped.js";
import { listItems } from "./list.js";

/**
 * Search by meaning (REQ-API-006, ADR 0157): the query is embedded with the model of the current
 * index, the index returns the most similar publications that have an opportunity (ADR 0198), and their listed opportunities come
 * back best match first, with the filters of the list. The query is never stored, and each user
 * has an hourly limit on searches.
 */

/** Embeds the query and returns the most similar publications of the current index. */
export type SearchPort = (query: string) => Promise<SearchResult>;

/** Searches per user per hour (REQ-API-006 AC3, REQ-ACC-005). */
export const SEARCHES_PER_USER_PER_HOUR = 60;

/** The position in the ranked results: how many items earlier pages held. */
const SearchCursorSchema = z.object({ O: z.number().int().min(1).max(10_000) }).strict();

export function encodeSearchCursor(offset: number): string {
  return btoa(JSON.stringify({ O: offset }))
    .replace(/\+/gu, "-")
    .replace(/\//gu, "_")
    .replace(/=+$/u, "");
}

export function decodeSearchCursor(text: string): number | null {
  try {
    const parsed = SearchCursorSchema.safeParse(
      JSON.parse(atob(text.replace(/-/gu, "+").replace(/_/gu, "/"))),
    );
    return parsed.success ? parsed.data.O : null;
  } catch {
    return null;
  }
}

export type SearchOutcome =
  | { Kind: "ok"; Response: OpportunitySearchResponse }
  | { Kind: "unavailable"; Reason: "budget-exhausted" | "invalid-output" | "provider-error" };

/** The page of `query` that starts after `offset` items. */
export async function searchOpportunities(
  scope: OrgScope,
  search: SearchPort,
  query: SearchOpportunitiesQuery,
  offset: number,
): Promise<SearchOutcome> {
  const result = await search(query.q);
  if (!result.Ok) return { Kind: "unavailable", Reason: result.Reason };
  const similarity = new Map<string, number>();
  for (const hit of result.Hits) {
    if (!similarity.has(hit.PublicationId)) similarity.set(hit.PublicationId, hit.Score);
  }
  if (similarity.size === 0) {
    return { Kind: "ok", Response: { Items: [], NextCursor: null } };
  }
  const items = await listItems(scope, query, null, 1_000, [...similarity.keys()]);
  const ranked: OpportunitySearchItem[] = items
    .map((entry) => ({ ...entry, Similarity: similarity.get(entry.Publication.Id) ?? 0 }))
    .sort((a, b) => b.Similarity - a.Similarity || b.Score - a.Score || a.Id.localeCompare(b.Id));
  const page = ranked.slice(offset, offset + query.limit);
  const next = offset + page.length;
  return {
    Kind: "ok",
    Response: {
      Items: page,
      NextCursor: next < ranked.length ? encodeSearchCursor(next) : null,
    },
  };
}
