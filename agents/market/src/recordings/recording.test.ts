import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { tavilySearch } from "../search/tavily.js";

import {
  CachedRecordingStore,
  DirRecordingStore,
  R2RestRecordingStore,
  loadManifests,
} from "./node-stores.js";
import {
  MemoryRecordingStore,
  RecordingError,
  SearchRecordingManifestSchema,
  loadRecording,
  recordSearch,
  sha256Hex,
} from "./recording.js";

const KEY = "tvly-test-key-not-real";
const NOW = new Date("2026-12-03T10:00:00.000Z");

const BODY = JSON.stringify({
  query: "scheduling software vendors",
  answer: null,
  results: [
    {
      title: "Vendor One",
      url: "https://one.example",
      content: "Planned text of vendor one.",
    },
    { title: "Insecure", url: "http://two.example", content: "Dropped." },
    { title: "Vendor Three", url: "https://three.example", content: "Text three." },
  ],
});

function stubFetch(body: string) {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(body);
  }) as typeof fetch;
  return { fn, calls };
}

const request = {
  Id: "rec-0001",
  Query: "  scheduling software vendors ",
  Depth: "basic" as const,
  MaxResults: 5,
  TimeoutMs: 1000,
};

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("REQ-AGENT-013: recorded search results (ADR 0039, ADR 0129)", () => {
  it("REQ-AGENT-013: AC5 the recorder stores the raw body and writes a manifest without result text or key", async () => {
    const store = new MemoryRecordingStore();
    const manifest = await recordSearch(
      { Fetch: stubFetch(BODY).fn, ApiKey: KEY, Stores: [store], Now: () => NOW },
      request,
    );
    expect(manifest).toEqual({
      Id: "rec-0001",
      Query: "scheduling software vendors",
      RecordedAt: NOW.toISOString(),
      Provider: "tavily",
      Parameters: { Depth: "basic", MaxResults: 5 },
      ResultCount: 2,
      Sha256: await sha256Hex(new TextEncoder().encode(BODY)),
      ObjectKey: "tavily/rec-0001.json",
    });
    const text = JSON.stringify(manifest);
    expect(text).not.toContain("Vendor One");
    expect(text).not.toContain("one.example");
    expect(text).not.toContain(KEY);
    expect(new TextDecoder().decode(store.Objects.get("tavily/rec-0001.json"))).toBe(BODY);
  });

  it("REQ-AGENT-013: AC5 a replayed recording gives what the live call gave, with the recording time", async () => {
    const store = new MemoryRecordingStore();
    const { fn } = stubFetch(BODY);
    const manifest = await recordSearch(
      { Fetch: fn, ApiKey: KEY, Stores: [store], Now: () => NOW },
      request,
    );
    const live = await tavilySearch(
      fn,
      KEY,
      { Query: "q q q", MaxResults: 5, Depth: "basic", TimeoutMs: 1000 },
      () => NOW,
    );
    expect(await loadRecording(manifest, store)).toEqual(live.Results);
  });

  it("REQ-TEST-003: a recording that is missing or does not match its hash is refused", async () => {
    const store = new MemoryRecordingStore();
    const manifest = await recordSearch(
      { Fetch: stubFetch(BODY).fn, ApiKey: KEY, Stores: [store], Now: () => NOW },
      request,
    );
    await expect(loadRecording(manifest, new MemoryRecordingStore())).rejects.toBeInstanceOf(
      RecordingError,
    );
    await store.put(manifest.ObjectKey, new TextEncoder().encode(BODY.replace("One", "Two")));
    await expect(loadRecording(manifest, store)).rejects.toThrow(/hash/u);
  });

  it("REQ-AGENT-013: AC5 the manifest schema rejects result text and a malformed ID", () => {
    const manifest = {
      Id: "rec-0001",
      Query: "q q q",
      RecordedAt: NOW.toISOString(),
      Provider: "tavily",
      Parameters: { Depth: "basic", MaxResults: 5 },
      ResultCount: 1,
      Sha256: "a".repeat(64),
      ObjectKey: "tavily/rec-0001.json",
    };
    expect(SearchRecordingManifestSchema.safeParse(manifest).success).toBe(true);
    expect(
      SearchRecordingManifestSchema.safeParse({ ...manifest, Results: [{ Title: "x" }] }).success,
    ).toBe(false);
    expect(SearchRecordingManifestSchema.safeParse({ ...manifest, Id: "rec-1" }).success).toBe(
      false,
    );
  });

  it("REQ-TEST-003: the cache serves a body read once from the bucket, without a second read", async () => {
    const dir = await mkdtemp(join(tmpdir(), "roi-rec-"));
    dirs.push(dir);
    const reads: string[] = [];
    const bucketFetch = (async (input: RequestInfo | URL) => {
      reads.push(String(input));
      return new Response(BODY);
    }) as typeof fetch;
    const store = new CachedRecordingStore(
      new DirRecordingStore(dir),
      new R2RestRecordingStore({ AccountId: "acc", Bucket: "bucket", Fetch: bucketFetch }),
    );
    expect(new TextDecoder().decode((await store.get("tavily/rec-0001.json"))!)).toBe(BODY);
    expect(new TextDecoder().decode((await store.get("tavily/rec-0001.json"))!)).toBe(BODY);
    expect(reads).toEqual([
      "https://api.cloudflare.com/client/v4/accounts/acc/r2/buckets/bucket/objects/tavily/rec-0001.json",
    ]);
  });

  it("REQ-AGENT-013: AC5 every committed manifest parses and is named by its ID", async () => {
    const manifests = await loadManifests();
    for (const [id, manifest] of manifests) {
      expect(manifest.Id).toBe(id);
      expect(manifest.Provider).toBe("tavily");
    }
  });
});
