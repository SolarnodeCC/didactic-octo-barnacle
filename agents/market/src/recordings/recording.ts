import { IsoDateTimeSchema, SearchQuerySchema, type SearchResult } from "@roi/models";
import { z } from "zod";

import { parseTavilyBody, tavilySearchRaw, type SearchDepth } from "../search/tavily.js";

/**
 * Recorded search results (ADR 0039, ADR 0129). A recording is the raw response of one live
 * Tavily search, stored in a private object store, never in git. The repository holds only its
 * manifest: the query, the date, the provider, the parameters, the result count, and the SHA-256
 * of the stored body, without result text. Evals and contract tests replay recordings and make no
 * live search call (REQ-AGENT-013 AC5, REQ-TEST-003).
 */

export const RECORDING_ID = /^rec-\d{4}$/u;

export const SearchRecordingManifestSchema = z
  .object({
    Id: z.string().regex(RECORDING_ID),
    Query: SearchQuerySchema,
    RecordedAt: IsoDateTimeSchema,
    Provider: z.literal("tavily"),
    Parameters: z
      .object({
        Depth: z.enum(["basic", "advanced"]),
        MaxResults: z.number().int().min(1).max(20),
      })
      .strict(),
    ResultCount: z.number().int().min(0),
    Sha256: z.string().regex(/^[0-9a-f]{64}$/u),
    ObjectKey: z.string().regex(/^tavily\/rec-\d{4}\.json$/u),
  })
  .strict();
export type SearchRecordingManifest = z.infer<typeof SearchRecordingManifestSchema>;

/** Where recorded bodies live: the private R2 bucket, a local cache, or memory in tests. */
export interface RecordingStore {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, body: Uint8Array): Promise<void>;
}

export class MemoryRecordingStore implements RecordingStore {
  readonly Objects = new Map<string, Uint8Array>();

  get(key: string): Promise<Uint8Array | null> {
    return Promise.resolve(this.Objects.get(key) ?? null);
  }

  put(key: string, body: Uint8Array): Promise<void> {
    this.Objects.set(key, body);
    return Promise.resolve();
  }
}

export async function sha256Hex(body: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", body as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class RecordingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecordingError";
  }
}

/**
 * Replays a recording: reads the body from the store, checks its hash against the manifest, and
 * maps it as the live call does, with `RetrievedAt` set to the recording time.
 */
export async function loadRecording(
  manifest: SearchRecordingManifest,
  store: RecordingStore,
): Promise<SearchResult[]> {
  const body = await store.get(manifest.ObjectKey);
  if (body === null) {
    throw new RecordingError(`recording ${manifest.Id} is not in the store`);
  }
  if ((await sha256Hex(body)) !== manifest.Sha256) {
    throw new RecordingError(`recording ${manifest.Id} does not match its manifest hash`);
  }
  const results = parseTavilyBody(
    new TextDecoder().decode(body),
    manifest.Parameters.MaxResults,
    manifest.RecordedAt,
  );
  if (results.length !== manifest.ResultCount) {
    throw new RecordingError(`recording ${manifest.Id} has a different result count`);
  }
  return results;
}

export type RecordDeps = {
  Fetch: typeof fetch;
  /** The Tavily key; sent only in the request header, never stored. */
  ApiKey: string;
  /** Every store the body is written to, for example the private bucket and a local cache. */
  Stores: readonly RecordingStore[];
  Now: () => Date;
};

export type RecordRequest = {
  Id: string;
  Query: string;
  Depth: SearchDepth;
  MaxResults: number;
  TimeoutMs: number;
};

/** Makes one live search, stores the raw body, and returns the manifest to commit. */
export async function recordSearch(
  deps: RecordDeps,
  request: RecordRequest,
): Promise<SearchRecordingManifest> {
  const query = SearchQuerySchema.parse(request.Query);
  const recordedAt = deps.Now().toISOString();
  const text = await tavilySearchRaw(deps.Fetch, deps.ApiKey, {
    Query: query,
    MaxResults: request.MaxResults,
    Depth: request.Depth,
    TimeoutMs: request.TimeoutMs,
  });
  const results = parseTavilyBody(text, request.MaxResults, recordedAt);
  const body = new TextEncoder().encode(text);
  const objectKey = `tavily/${request.Id}.json`;
  for (const store of deps.Stores) {
    await store.put(objectKey, body);
  }
  return SearchRecordingManifestSchema.parse({
    Id: request.Id,
    Query: query,
    RecordedAt: recordedAt,
    Provider: "tavily",
    Parameters: { Depth: request.Depth, MaxResults: request.MaxResults },
    ResultCount: results.length,
    Sha256: await sha256Hex(body),
    ObjectKey: objectKey,
  });
}
