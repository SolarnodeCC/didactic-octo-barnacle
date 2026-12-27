import { describe, expect, it } from "vitest";

import { bootstrapEnvironment, desiredResources } from "./bootstrap.js";
import {
  CloudflareApiError,
  CloudflareConfigError,
  VECTORIZE_DIMENSIONS,
  VECTORIZE_METRIC,
  createCloudflareClient,
} from "./cloudflare-client.js";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "fake-cloudflare-token";

type Call = { method: string; path: string; auth: string | null; body: unknown };

/** A Cloudflare account in memory that answers the endpoints the client uses. */
function fakeAccount(
  seed: {
    d1?: string[];
    queues?: string[];
    other?: string[];
    gateways?: Array<{ id: string; authentication?: boolean }>;
  } = {},
) {
  const store = {
    d1: [...(seed.d1 ?? []), ...(seed.other ?? [])],
    r2: [...(seed.other ?? [])],
    queues: [...(seed.queues ?? [])],
    vectorize: [] as string[],
    metadataIndexes: [] as Array<{ index: string; propertyName: string; indexType: string }>,
    gateways: [...(seed.gateways ?? [])] as Array<{ id: string; authentication?: boolean }>,
  };
  const calls: Call[] = [];

  const ok = (result: unknown) => Response.json({ success: true, errors: [], result });

  const fetchFn: typeof fetch = (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(`/client/v4/accounts/${ACCOUNT}`, "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = new Headers(init?.headers);
    calls.push({ method, path, auth: headers.get("authorization"), body });

    if (method === "GET") {
      const page = Number(url.searchParams.get("page") ?? 1);
      const perPage = Number(url.searchParams.get("per_page") ?? 100);
      const slice = <T>(items: T[]) => items.slice((page - 1) * perPage, page * perPage);
      if (path === "/d1/database")
        return Promise.resolve(ok(slice(store.d1).map((name) => ({ name }))));
      if (path === "/r2/buckets")
        return Promise.resolve(ok({ buckets: slice(store.r2).map((name) => ({ name })) }));
      if (path === "/queues")
        return Promise.resolve(ok(slice(store.queues).map((queue_name) => ({ queue_name }))));
      if (path === "/vectorize/v2/indexes")
        return Promise.resolve(ok(slice(store.vectorize).map((name) => ({ name }))));
      const listed = /^\/vectorize\/v2\/indexes\/([^/]+)\/metadata_index\/list$/u.exec(path);
      if (listed)
        return Promise.resolve(
          ok({
            metadataIndexes: store.metadataIndexes
              .filter((item) => item.index === listed[1])
              .map(({ propertyName, indexType }) => ({ propertyName, indexType })),
          }),
        );
      if (path === "/ai-gateway/gateways") return Promise.resolve(ok(slice(store.gateways)));
    } else {
      const name = body?.name ?? body?.queue_name ?? body?.id;
      if (path === "/d1/database") store.d1.push(name);
      else if (path === "/r2/buckets") store.r2.push(name);
      else if (path === "/queues") store.queues.push(name);
      else if (path === "/vectorize/v2/indexes") store.vectorize.push(name);
      else if (path === "/ai-gateway/gateways")
        store.gateways.push({ id: name, authentication: body.authentication });
      else if (/^\/vectorize\/v2\/indexes\/[^/]+\/metadata_index\/create$/u.test(path))
        store.metadataIndexes.push({
          index: path.split("/")[4] ?? "",
          propertyName: body.propertyName,
          indexType: body.indexType,
        });
      else
        return Promise.resolve(
          Response.json({ success: false, errors: [{ message: "no route" }] }, { status: 404 }),
        );
      return Promise.resolve(ok({}));
    }
    return Promise.resolve(
      Response.json({ success: false, errors: [{ message: "no route" }] }, { status: 404 }),
    );
  };

  return { fetchFn, calls, store };
}

describe("REQ-NFR-020: Cloudflare bootstrap client", () => {
  it("REQ-NFR-020: apply creates every missing staging resource, a second run creates nothing", async () => {
    const account = fakeAccount();
    const client = createCloudflareClient({
      AccountId: ACCOUNT,
      ApiToken: TOKEN,
      Fetch: account.fetchFn,
    });

    const first = await bootstrapEnvironment({
      Environment: "staging",
      Mode: "apply",
      Client: client,
    });
    expect(first.Created).toHaveLength(desiredResources("staging").length);
    expect(first.Drift.Missing).toEqual([]);

    const second = await bootstrapEnvironment({
      Environment: "staging",
      Mode: "apply",
      Client: client,
    });
    expect(second.Created).toEqual([]);
    expect(second.Drift.Missing).toEqual([]);
    expect(second.Drift.Extra).toEqual([]);
  });

  it("REQ-NFR-020: skips resources that already exist, such as the staging D1 database", async () => {
    const account = fakeAccount({ d1: ["roi-staging"] });
    const client = createCloudflareClient({
      AccountId: ACCOUNT,
      ApiToken: TOKEN,
      Fetch: account.fetchFn,
    });

    const result = await bootstrapEnvironment({
      Environment: "staging",
      Mode: "apply",
      Client: client,
    });
    expect(result.Created.map((r) => r.Kind)).not.toContain("d1");
    expect(account.calls.filter((c) => c.method === "POST" && c.path === "/d1/database")).toEqual(
      [],
    );
  });

  it("REQ-NFR-020: plan mode only reads and reports drift", async () => {
    const account = fakeAccount();
    const client = createCloudflareClient({
      AccountId: ACCOUNT,
      ApiToken: TOKEN,
      Fetch: account.fetchFn,
    });

    const result = await bootstrapEnvironment({
      Environment: "staging",
      Mode: "plan",
      Client: client,
    });
    expect(result.Drift.Missing).toHaveLength(desiredResources("staging").length);
    expect(account.calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("REQ-NFR-020: creates the dead-letter queue as its own queue and a Vectorize index with fixed settings", async () => {
    const account = fakeAccount();
    const client = createCloudflareClient({
      AccountId: ACCOUNT,
      ApiToken: TOKEN,
      Fetch: account.fetchFn,
    });
    await bootstrapEnvironment({ Environment: "staging", Mode: "apply", Client: client });

    expect(account.store.queues.sort()).toEqual([
      "roi-documents-dlq-staging",
      "roi-documents-staging",
      "roi-embeddings-dlq-staging",
      "roi-embeddings-staging",
      "roi-models-dlq-staging",
      "roi-models-staging",
      "roi-publications-dlq-staging",
      "roi-publications-staging",
      "roi-texts-dlq-staging",
      "roi-texts-staging",
    ]);
    const vectorize = account.calls.find(
      (c) => c.method === "POST" && c.path === "/vectorize/v2/indexes",
    );
    expect(vectorize?.body).toEqual({
      name: "roi-publications-staging",
      config: { dimensions: VECTORIZE_DIMENSIONS, metric: VECTORIZE_METRIC },
    });
    expect([VECTORIZE_DIMENSIONS, VECTORIZE_METRIC]).toEqual([768, "cosine"]);
    // REQ-PROC-002 AC1: the metadata indexes exist before the first vector is written.
    expect(account.store.metadataIndexes).toEqual([
      { index: "roi-publications-staging", propertyName: "source", indexType: "string" },
      { index: "roi-publications-staging", propertyName: "published_day", indexType: "number" },
      { index: "roi-publications-staging", propertyName: "has_opportunity", indexType: "number" },
    ]);
  });

  it("REQ-NFR-020: ignores resources of other projects and of other environments", async () => {
    const account = fakeAccount({
      other: ["taakhelden-db", "qesto-staging"],
      d1: ["roi-production"],
    });
    const client = createCloudflareClient({
      AccountId: ACCOUNT,
      ApiToken: TOKEN,
      Fetch: account.fetchFn,
    });

    const found = await client.list();
    expect(found.map((r) => r.Name).sort()).toEqual(["roi-production"]);
    const result = await bootstrapEnvironment({
      Environment: "staging",
      Mode: "plan",
      Client: client,
    });
    expect(result.Drift.Extra).toEqual([]);
  });

  it("REQ-NFR-020: reads every page of a list", async () => {
    const names = Array.from({ length: 130 }, (_, i) => `roi-extra-${i}`);
    const account = fakeAccount({ d1: names });
    const client = createCloudflareClient({
      AccountId: ACCOUNT,
      ApiToken: TOKEN,
      Fetch: account.fetchFn,
    });

    const found = await client.list();
    expect(found.filter((r) => r.Kind === "d1")).toHaveLength(130);
  });

  it("REQ-NFR-020: sends the token only as a bearer header and keeps it out of errors", async () => {
    const account = fakeAccount();
    const client = createCloudflareClient({
      AccountId: ACCOUNT,
      ApiToken: TOKEN,
      Fetch: account.fetchFn,
    });
    await client.list();
    expect(account.calls.every((c) => c.auth === `Bearer ${TOKEN}`)).toBe(true);

    const failing: typeof fetch = () =>
      Promise.resolve(
        Response.json({ success: false, errors: [{ message: "forbidden" }] }, { status: 403 }),
      );
    const broken = createCloudflareClient({ AccountId: ACCOUNT, ApiToken: TOKEN, Fetch: failing });
    const error = await broken.list().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CloudflareApiError);
    expect((error as Error).message).toContain("HTTP 403: forbidden");
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it("REQ-NFR-020: fails loudly when the API answers success: false with HTTP 200", async () => {
    const failing: typeof fetch = () =>
      Promise.resolve(Response.json({ success: false, errors: [{ message: "bad" }] }));
    const client = createCloudflareClient({ AccountId: ACCOUNT, ApiToken: TOKEN, Fetch: failing });
    await expect(client.create({ Kind: "d1", Name: "roi-staging" })).rejects.toThrow(/bad/);
  });

  it("REQ-NFR-021: accepts `errors: null` on success, as the Queues API sends it (AC14)", async () => {
    const queues: typeof fetch = (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/queues")) {
        return Promise.resolve(
          Response.json({
            success: true,
            errors: null,
            messages: null,
            result: [{ queue_name: "roi-publications-staging" }],
            result_info: { page: 1, per_page: 100, count: 1, total_count: 1, total_pages: 1 },
          }),
        );
      }
      const empty = path.endsWith("/r2/buckets") ? { buckets: [] } : [];
      return Promise.resolve(Response.json({ success: true, errors: [], result: empty }));
    };
    const client = createCloudflareClient({ AccountId: ACCOUNT, ApiToken: TOKEN, Fetch: queues });
    const names = (await client.list()).filter((r) => r.Kind === "queue").map((r) => r.Name);
    expect(names).toContain("roi-publications-staging");
  });

  it("REQ-NFR-021: an answer that is no envelope names the field, never the value (AC14)", async () => {
    const odd: typeof fetch = () =>
      Promise.resolve(Response.json({ success: "yes", result: [{ name: "roi-staging" }] }));
    const client = createCloudflareClient({ AccountId: ACCOUNT, ApiToken: TOKEN, Fetch: odd });
    const error = await client.list().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CloudflareApiError);
    expect((error as Error).message).toContain(
      "HTTP 200: unexpected answer (success: invalid_type)",
    );
    expect((error as Error).message).not.toContain("yes");
  });

  it("REQ-NFR-021: a list of another shape fails loudly instead of reading as empty (AC14)", async () => {
    for (const [path, result] of [
      ["/d1/database", { databases: [{ name: "roi-staging" }] }],
      ["/d1/database", [{ title: "roi-staging" }]],
      ["/r2/buckets", { buckets: "roi-staging" }],
      ["/ai-gateway/gateways", [{ name: "roi-staging", authentication: true }]],
    ] as const) {
      const fetchFn: typeof fetch = (input) => {
        const requested = new URL(String(input)).pathname.replace(
          `/client/v4/accounts/${ACCOUNT}`,
          "",
        );
        return Promise.resolve(
          Response.json({
            success: true,
            errors: [],
            result:
              requested === path ? result : requested === "/r2/buckets" ? { buckets: [] } : [],
          }),
        );
      };
      const client = createCloudflareClient({
        AccountId: ACCOUNT,
        ApiToken: TOKEN,
        Fetch: fetchFn,
      });
      await expect(client.list()).rejects.toThrow(
        new RegExp(`GET ${path} returned an unexpected shape`, "u"),
      );
    }
  });

  it("REQ-NFR-021: an answer that is not an API envelope fails with its HTTP status (AC14)", async () => {
    const fetchFn: typeof fetch = () => Promise.resolve(Response.json([{ name: "roi-staging" }]));
    const client = createCloudflareClient({ AccountId: ACCOUNT, ApiToken: TOKEN, Fetch: fetchFn });
    await expect(client.list()).rejects.toThrow(CloudflareApiError);
  });

  it("REQ-NFR-020: rejects a malformed account ID before any request and never prints it", () => {
    const account = fakeAccount();
    const bad = `"${ACCOUNT}"`;
    expect(() =>
      createCloudflareClient({ AccountId: bad, ApiToken: TOKEN, Fetch: account.fetchFn }),
    ).toThrow(CloudflareConfigError);
    try {
      createCloudflareClient({ AccountId: bad, ApiToken: TOKEN, Fetch: account.fetchFn });
    } catch (error) {
      expect((error as Error).message).toContain("got 34 characters");
      expect((error as Error).message).not.toContain(ACCOUNT);
    }
    expect(account.calls).toEqual([]);
  });

  it("REQ-NFR-020: trims whitespace around the account ID and token, as pasted secrets often have", async () => {
    const account = fakeAccount();
    const client = createCloudflareClient({
      AccountId: `${ACCOUNT}\n`,
      ApiToken: ` ${TOKEN}\n`,
      Fetch: account.fetchFn,
    });
    await client.list();
    expect(account.calls[0]?.auth).toBe(`Bearer ${TOKEN}`);
  });

  it("REQ-NFR-020: rejects a token with whitespace inside", () => {
    expect(() =>
      createCloudflareClient({
        AccountId: ACCOUNT,
        ApiToken: "abc def",
        Fetch: fakeAccount().fetchFn,
      }),
    ).toThrow(/whitespace/);
  });
});

describe("REQ-NFR-003: AI Gateways are created and checked with Authenticated Gateway on (ADR 0120)", () => {
  const client = (account: ReturnType<typeof fakeAccount>) =>
    createCloudflareClient({ AccountId: ACCOUNT, ApiToken: TOKEN, Fetch: account.fetchFn });

  it("REQ-NFR-003: bootstrap creates the gateway with authentication on and reports no open gateway", async () => {
    const account = fakeAccount();
    const result = await bootstrapEnvironment({
      Environment: "staging",
      Mode: "apply",
      Client: client(account),
    });
    const created = account.calls.find(
      (call) => call.method === "POST" && call.path === "/ai-gateway/gateways",
    );
    expect(created?.body).toMatchObject({ id: "roi-staging", authentication: true });
    expect(result.Drift.Unauthenticated).toEqual([]);
  });

  it.each([
    ["off", { id: "roi-staging", authentication: false }],
    ["not reported", { id: "roi-staging" }],
  ])(
    "REQ-NFR-003: a gateway whose authentication is %s is reported as drift",
    async (_label, gateway) => {
      const account = fakeAccount({ gateways: [gateway] });
      const result = await bootstrapEnvironment({
        Environment: "staging",
        Mode: "plan",
        Client: client(account),
      });
      expect(result.Drift.Unauthenticated).toEqual([{ Kind: "ai-gateway", Name: "roi-staging" }]);
    },
  );

  it("REQ-NFR-003: another environment's open gateway is not drift for this one", async () => {
    const account = fakeAccount({
      gateways: [
        { id: "roi-staging", authentication: true },
        { id: "roi-preview", authentication: false },
      ],
    });
    const result = await bootstrapEnvironment({
      Environment: "staging",
      Mode: "plan",
      Client: client(account),
    });
    expect(result.Drift.Unauthenticated).toEqual([]);
  });
});
