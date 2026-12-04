import { z } from "zod";

import {
  PUBLICATION_METADATA_INDEXES,
  parseMetadataIndexName,
  type DesiredResource,
  type EnvironmentName,
  type ExistingResource,
  type ResourceClient,
  type ResourceKind,
} from "./bootstrap.js";

/** Vectorize index settings; both are fixed once the index exists (ADR 0027). */
export const VECTORIZE_DIMENSIONS = 768;
export const VECTORIZE_METRIC = "cosine";

/** Every resource this project creates is named `roi-...`; other names are not ours. */
const PROJECT_PREFIX = "roi-";
const PAGE_SIZE = 100;

export type CloudflareClientOptions = {
  AccountId: string;
  /** Bearer token; never logged and never part of an error message. */
  ApiToken: string;
  Fetch?: typeof fetch;
};

/**
 * Answers of the Cloudflare API are parsed with these schemas before use (REQ-NFR-021 AC14).
 * A list of another shape fails the run loudly instead of reading as "nothing exists", which
 * would make the bootstrap create resources again or pass a drift check it should fail.
 */
// Some endpoints (Queues) send `"errors": null` on success; others send `[]`.
const ApiEnvelopeSchema = z.object({
  success: z.boolean(),
  errors: z
    .array(
      z.object({
        code: z.union([z.number(), z.string()]).nullish(),
        message: z.string().nullish(),
      }),
    )
    .nullish(),
  result: z.unknown().optional(),
});

const NamedListSchema = (key: string) => z.array(z.object({ [key]: z.string() }));
const R2BucketListSchema = z.object({ buckets: z.array(z.object({ name: z.string() })).nullish() });
const MetadataIndexListSchema = z.object({
  metadataIndexes: z.array(z.object({ propertyName: z.string() })).nullish(),
});
const GatewayListSchema = z.array(
  z.object({ id: z.string(), authentication: z.unknown().optional() }),
);

/** Where a schema failed, by field path and rule only, never by value. */
function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.code}`)
    .join("; ");
}

/** A credential has the wrong shape; raised before any request is made. */
export class CloudflareConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CloudflareConfigError";
  }
}

/**
 * Checks the account ID and token before the first request. A wrong account ID
 * otherwise shows up as a vague 404 ("could not route"). Only lengths are named in
 * the messages, never the values.
 */
export function normalizeCredentials(input: { AccountId: string; ApiToken: string }): {
  AccountId: string;
  ApiToken: string;
} {
  const accountId = input.AccountId.trim();
  const apiToken = input.ApiToken.trim();
  if (!/^[0-9a-f]{32}$/i.test(accountId)) {
    throw new CloudflareConfigError(
      `CLOUDFLARE_ACCOUNT_ID must be the 32-character hexadecimal account ID from the Cloudflare dashboard, without quotes or spaces (got ${accountId.length} characters).`,
    );
  }
  if (apiToken.length === 0 || /\s/.test(apiToken)) {
    throw new CloudflareConfigError(
      "CLOUDFLARE_API_TOKEN is empty or contains whitespace; paste the token without spaces or line breaks.",
    );
  }
  return { AccountId: accountId, ApiToken: apiToken };
}

export class CloudflareApiError extends Error {
  constructor(
    message: string,
    readonly Status: number,
  ) {
    super(message);
    this.name = "CloudflareApiError";
  }
}

/** Kinds this client can create. Durable Object namespaces come from a Worker deploy (ADR 0027). */
export const CREATABLE_KINDS: readonly ResourceKind[] = [
  "d1",
  "r2",
  "queue",
  "queue-dlq",
  "vectorize",
  "ai-gateway",
];

/** `roi-<queue>-dlq-<env>`: the page and the PDF queues each have one (ADR 0047). */
function isDeadLetterQueue(name: string): boolean {
  return /^roi-[a-z]+-dlq-/u.test(name);
}

/**
 * Cloudflare REST client behind the bootstrap script (REQ-NFR-020, ADR 0020).
 * `list` only reports `roi-` resources, so other projects in the account never
 * show up as drift. `create` only makes what is missing; the script decides that.
 */
export function createCloudflareClient(options: CloudflareClientOptions): ResourceClient {
  const fetchFn = options.Fetch ?? fetch;
  const credentials = normalizeCredentials(options);
  const base = `https://api.cloudflare.com/client/v4/accounts/${credentials.AccountId}`;

  async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    const response = await fetchFn(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${credentials.ApiToken}`,
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      json = undefined;
    }
    const parsed = ApiEnvelopeSchema.safeParse(json);
    const envelope = parsed.success ? parsed.data : undefined;
    if (!response.ok || !envelope?.success) {
      const reason = envelope
        ? envelope.errors?.map((e) => e.message ?? String(e.code)).join("; ")
        : `unexpected answer (${parsed.success ? "no envelope" : describeIssues(parsed.error)})`;
      throw new CloudflareApiError(
        `${method} ${path} failed with HTTP ${response.status}${reason ? `: ${reason}` : ""}`,
        response.status,
      );
    }
    return envelope.result;
  }

  /** Parse a result with its schema, or fail with the path that did not match. */
  function expectShape<S extends z.ZodType>(schema: S, path: string, result: unknown): z.infer<S> {
    const parsed = schema.safeParse(result);
    if (!parsed.success) {
      throw new CloudflareApiError(
        `GET ${path} returned an unexpected shape (${describeIssues(parsed.error)})`,
        200,
      );
    }
    return parsed.data;
  }

  /** Reads all pages of a list endpoint with `page` and `per_page`. */
  async function listPages<T>(
    path: string,
    pick: (result: unknown, path: string) => T[],
  ): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; ; page += 1) {
      const result = await call("GET", `${path}?page=${page}&per_page=${PAGE_SIZE}`);
      const batch = pick(result, path);
      items.push(...batch);
      if (batch.length < PAGE_SIZE) {
        return items;
      }
    }
  }

  const named = (key: string) => (result: unknown, path: string) =>
    expectShape(NamedListSchema(key), path, result ?? []).map((item) => item[key] ?? "");

  return {
    async list(): Promise<ExistingResource[]> {
      const found: ExistingResource[] = [];
      const add = (kind: ResourceKind, names: string[]) => {
        for (const name of names.filter((n) => n.startsWith(PROJECT_PREFIX))) {
          found.push({ Kind: kind, Name: name });
        }
      };

      add("d1", await listPages("/d1/database", named("name")));
      add(
        "r2",
        await listPages("/r2/buckets", (result, path) =>
          (expectShape(R2BucketListSchema, path, result).buckets ?? []).map((b) => b.name),
        ),
      );
      const queues = await listPages("/queues", named("queue_name"));
      add(
        "queue",
        queues.filter((name) => !isDeadLetterQueue(name)),
      );
      add("queue-dlq", queues.filter(isDeadLetterQueue));
      const indexes = await listPages("/vectorize/v2/indexes", named("name"));
      add("vectorize", indexes);
      for (const index of indexes.filter((name) => name.startsWith(PROJECT_PREFIX))) {
        const path = `/vectorize/v2/indexes/${index}/metadata_index/list`;
        const result = expectShape(MetadataIndexListSchema, path, await call("GET", path));
        // Named `<property>@<index>`; the index is ours, so its metadata indexes are too.
        for (const item of result.metadataIndexes ?? []) {
          found.push({
            Kind: "vectorize-metadata-index",
            Name: `${item.propertyName}@${index}`,
          });
        }
      }
      // Authenticated Gateway is read with the gateway: anything but `true` counts as off,
      // so a changed or missing field fails the drift check instead of passing it (ADR 0120).
      const gateways = await listPages("/ai-gateway/gateways", (result, path) =>
        expectShape(GatewayListSchema, path, result ?? []),
      );
      for (const gateway of gateways) {
        const id = gateway.id;
        if (id.startsWith(PROJECT_PREFIX)) {
          found.push({
            Kind: "ai-gateway",
            Name: id,
            Authenticated: gateway.authentication === true,
          });
        }
      }
      return found;
    },

    async create(resource: DesiredResource): Promise<void> {
      switch (resource.Kind) {
        case "d1":
          await call("POST", "/d1/database", { name: resource.Name });
          return;
        case "r2":
          await call("POST", "/r2/buckets", { name: resource.Name });
          return;
        case "queue":
        case "queue-dlq":
          await call("POST", "/queues", { queue_name: resource.Name });
          return;
        case "vectorize":
          await call("POST", "/vectorize/v2/indexes", {
            name: resource.Name,
            config: { dimensions: VECTORIZE_DIMENSIONS, metric: VECTORIZE_METRIC },
          });
          return;
        case "vectorize-metadata-index": {
          const { Index, Property } = parseMetadataIndexName(resource.Name);
          const type =
            PUBLICATION_METADATA_INDEXES[Property as keyof typeof PUBLICATION_METADATA_INDEXES];
          await call("POST", `/vectorize/v2/indexes/${Index}/metadata_index/create`, {
            propertyName: Property,
            indexType: type,
          });
          return;
        }
        case "ai-gateway":
          await call("POST", "/ai-gateway/gateways", {
            id: resource.Name,
            // Only callers with a gateway token, or a Worker binding, can spend (ADR 0120).
            authentication: true,
            cache_ttl: 0,
            cache_invalidate_on_update: false,
            collect_logs: true,
            rate_limiting_interval: 0,
            rate_limiting_limit: 0,
          });
          return;
        default:
          throw new CloudflareApiError(
            `${resource.Kind} cannot be created by the bootstrap script`,
            0,
          );
      }
    },
  };
}

export type { EnvironmentName };
