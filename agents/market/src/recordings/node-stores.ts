import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  SearchRecordingManifestSchema,
  type RecordingStore,
  type SearchRecordingManifest,
} from "./recording.js";

/**
 * Node-only parts of the recordings (ADR 0039, ADR 0129): the private R2 bucket through the
 * Cloudflare REST API, a local cache directory outside the repository, and the manifests in
 * `agents/market/evals/recordings`. Not exported from the package root, so a Worker bundle never
 * pulls in `node:fs`.
 */

export const MARKET_EVALS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../evals");

export const RECORDINGS_DIR = join(MARKET_EVALS_DIR, "recordings");

/** The private bucket of the `evals` environment; never public (`wrangler.toml`). */
export const DEFAULT_FIXTURE_BUCKET = "roi-search-fixtures-staging";

export const DEFAULT_CACHE_DIR = join(homedir(), ".cache", "roi-search-fixtures");

/** A directory store, used as the local cache of recorded bodies. */
export class DirRecordingStore implements RecordingStore {
  constructor(readonly Dir: string = DEFAULT_CACHE_DIR) {}

  async get(key: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(join(this.Dir, key)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    const path = join(this.Dir, key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  }
}

export type R2RestOptions = {
  AccountId: string;
  Bucket: string;
  /** A Cloudflare API token with R2 access; omit where a proxy injects it. */
  ApiToken?: string;
  Fetch?: typeof fetch;
};

/** The private R2 bucket through `/accounts/{id}/r2/buckets/{bucket}/objects/{key}`. */
export class R2RestRecordingStore implements RecordingStore {
  constructor(private readonly options: R2RestOptions) {}

  private url(key: string): string {
    const { AccountId, Bucket } = this.options;
    return `https://api.cloudflare.com/client/v4/accounts/${AccountId}/r2/buckets/${Bucket}/objects/${key
      .split("/")
      .map(encodeURIComponent)
      .join("/")}`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return this.options.ApiToken === undefined
      ? extra
      : { ...extra, Authorization: `Bearer ${this.options.ApiToken}` };
  }

  async get(key: string): Promise<Uint8Array | null> {
    const response = await (this.options.Fetch ?? fetch)(this.url(key), {
      headers: this.headers(),
    });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`R2 read of ${key} failed (${response.status})`);
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    const response = await (this.options.Fetch ?? fetch)(this.url(key), {
      method: "PUT",
      headers: this.headers({ "Content-Type": "application/json" }),
      body: body as Uint8Array<ArrayBuffer>,
    });
    if (!response.ok) {
      throw new Error(`R2 write of ${key} failed (${response.status})`);
    }
  }
}

/** Reads the cache first and falls back to the bucket, filling the cache on a hit. */
export class CachedRecordingStore implements RecordingStore {
  constructor(
    private readonly cache: RecordingStore,
    private readonly origin: RecordingStore,
  ) {}

  async get(key: string): Promise<Uint8Array | null> {
    const cached = await this.cache.get(key);
    if (cached !== null) {
      return cached;
    }
    const body = await this.origin.get(key);
    if (body !== null) {
      await this.cache.put(key, body);
    }
    return body;
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    await this.origin.put(key, body);
    await this.cache.put(key, body);
  }
}

/** The manifests by ID. */
export async function loadManifests(
  dir: string = RECORDINGS_DIR,
): Promise<Map<string, SearchRecordingManifest>> {
  const manifests = new Map<string, SearchRecordingManifest>();
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return manifests;
  }
  for (const name of names.filter((n) => n.endsWith(".json")).sort()) {
    const manifest = SearchRecordingManifestSchema.parse(
      JSON.parse(await readFile(join(dir, name), "utf8")),
    );
    if (`${manifest.Id}.json` !== name) {
      throw new Error(`manifest ${name} holds ${manifest.Id}`);
    }
    manifests.set(manifest.Id, manifest);
  }
  return manifests;
}

/**
 * The store the evals read: the local cache, backed by the private bucket when an account is
 * known (`CLOUDFLARE_ACCOUNT_ID`, optional `CLOUDFLARE_API_TOKEN` and `SEARCH_FIXTURES_BUCKET`).
 */
export function evalRecordingStore(env: NodeJS.ProcessEnv = process.env): RecordingStore {
  const cache = new DirRecordingStore(env.SEARCH_FIXTURES_CACHE ?? DEFAULT_CACHE_DIR);
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  if (accountId === undefined || accountId === "") {
    return cache;
  }
  return new CachedRecordingStore(
    cache,
    new R2RestRecordingStore({
      AccountId: accountId,
      Bucket: env.SEARCH_FIXTURES_BUCKET ?? DEFAULT_FIXTURE_BUCKET,
      ...(env.CLOUDFLARE_API_TOKEN ? { ApiToken: env.CLOUDFLARE_API_TOKEN } : {}),
    }),
  );
}
