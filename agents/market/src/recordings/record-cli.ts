import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { DEFAULT_SEARCH_CONFIG } from "../search/search-tool.js";

import {
  DEFAULT_FIXTURE_BUCKET,
  DirRecordingStore,
  R2RestRecordingStore,
  RECORDINGS_DIR,
} from "./node-stores.js";
import { RECORDING_ID, recordSearch, type RecordingStore } from "./recording.js";

/**
 * Records search results for the golden sets (ADR 0039, ADR 0129):
 * `pnpm --filter @roi/agent-market run record -- <queries.json>`, where the file lists
 * `[{ "Id": "rec-0001", "Query": "..." }]`. Each query not yet recorded makes one live basic
 * search; the raw body goes to the private bucket and the local cache, and the manifest to
 * `evals/recordings`. Needs `SEARCH_PROVIDER_API_KEY` (or `TAVILY_API_KEY`) and
 * `CLOUDFLARE_ACCOUNT_ID`; `CLOUDFLARE_API_TOKEN` unless a proxy injects it.
 */

const QueriesSchema = z.array(
  z.object({ Id: z.string().regex(RECORDING_ID), Query: z.string() }).strict(),
);

async function main(argv: readonly string[]): Promise<void> {
  const file = argv[0];
  if (file === undefined) {
    throw new Error("usage: record <queries.json>");
  }
  const apiKey = process.env.SEARCH_PROVIDER_API_KEY ?? process.env.TAVILY_API_KEY;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!apiKey || !accountId) {
    throw new Error("set SEARCH_PROVIDER_API_KEY and CLOUDFLARE_ACCOUNT_ID");
  }
  const stores: RecordingStore[] = [
    new R2RestRecordingStore({
      AccountId: accountId,
      Bucket: process.env.SEARCH_FIXTURES_BUCKET ?? DEFAULT_FIXTURE_BUCKET,
      ...(process.env.CLOUDFLARE_API_TOKEN ? { ApiToken: process.env.CLOUDFLARE_API_TOKEN } : {}),
    }),
    new DirRecordingStore(process.env.SEARCH_FIXTURES_CACHE),
  ];
  const queries = QueriesSchema.parse(JSON.parse(await readFile(file, "utf8")));
  let recorded = 0;
  for (const { Id, Query } of queries) {
    const path = join(RECORDINGS_DIR, `${Id}.json`);
    if (existsSync(path)) {
      continue;
    }
    const manifest = await recordSearch(
      { Fetch: fetch, ApiKey: apiKey, Stores: stores, Now: () => new Date() },
      {
        Id,
        Query,
        Depth: DEFAULT_SEARCH_CONFIG.Depth,
        MaxResults: DEFAULT_SEARCH_CONFIG.MaxResults,
        TimeoutMs: 20_000,
      },
    );
    await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
    recorded += 1;
    console.log(`${Id}: ${manifest.ResultCount} results`);
  }
  console.log(`recorded ${recorded} of ${queries.length} queries`);
}

main(process.argv.slice(2).filter((arg) => arg !== "--")).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
