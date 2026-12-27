import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildOpenAlexUrl,
  fetchOpenAlexPage,
  OPENALEX_WORK_FIELDS,
  OpenAlexResponseError,
  parseOpenAlexPage,
} from "./client.js";
import { OpenAlexWorkSchema, type OpenAlexWork } from "./types.js";
import { type FetchFn } from "../../http/retry.js";

const backoff = { MaxAttempts: 3, BaseMs: 1, Sleep: () => Promise.resolve() };
// A fake placeholder, not a credential.
const OPENALEX_KEY = "fake-openalex-key";

describe("REQ-DATA-001: OpenAlex client", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("REQ-TEST-003: unexpected network fetch"))),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("REQ-DATA-001: filters on the start date and starts at the first cursor", () => {
    const url = new URL(buildOpenAlexUrl({ FromDate: "2026-09-29", ApiKey: "k" }));
    expect(url.searchParams.get("filter")).toBe("from_publication_date:2026-09-29,language:en");
    expect(url.searchParams.get("cursor")).toBe("*");
    expect(url.searchParams.get("per-page")).toBe("100");
    expect(url.searchParams.get("api_key")).toBeNull();
  });

  it("REQ-DATA-009: ends the window on the day of the run when it is given one", () => {
    const url = new URL(buildOpenAlexUrl({ FromDate: "2026-09-29", ToDate: "2026-10-30" }));
    expect(url.searchParams.get("filter")).toBe(
      "from_publication_date:2026-09-29,to_publication_date:2026-10-30,language:en",
    );
  });

  it("REQ-NFR-010: asks only for the fields the mapper reads", () => {
    // Every field of the work type, checked by the compiler: a new field must be listed.
    const fields: Record<keyof OpenAlexWork, true> = {
      id: true,
      title: true,
      display_name: true,
      type: true,
      publication_date: true,
      doi: true,
      ids: true,
      abstract_inverted_index: true,
      authorships: true,
      topics: true,
      primary_topic: true,
      cited_by_count: true,
      language: true,
      is_retracted: true,
      open_access: true,
      primary_location: true,
    };
    const url = new URL(buildOpenAlexUrl({ FromDate: "2026-09-29" }));
    const selected = (url.searchParams.get("select") ?? "").split(/,/u);
    expect(selected.sort()).toEqual(Object.keys(fields).sort());
    expect([...OPENALEX_WORK_FIELDS].sort()).toEqual(Object.keys(fields).sort());
  });

  it("REQ-DATA-001: filters on the configured work types and on having an abstract", () => {
    const url = new URL(
      buildOpenAlexUrl({
        FromDate: "2026-09-29",
        WorkTypes: ["article", " preprint ", ""],
        RequireAbstract: true,
      }),
    );
    expect(url.searchParams.get("filter")).toBe(
      "from_publication_date:2026-09-29,language:en,type:article|preprint,has_abstract:true",
    );
  });

  it("REQ-DATA-001: filters on the configured subfield IDs when there are any", () => {
    const url = new URL(
      buildOpenAlexUrl({ FromDate: "2026-09-29", SubfieldIds: ["1710", " 1709 ", ""] }),
    );
    expect(url.searchParams.get("filter")).toBe(
      "from_publication_date:2026-09-29,language:en,primary_topic.subfield.id:1710|1709",
    );
  });

  it("REQ-DATA-009: sorts by publication date so a saved cursor stays stable between runs", () => {
    const url = new URL(buildOpenAlexUrl({ FromDate: "2026-09-29" }));
    expect(url.searchParams.get("sort")).toBe("publication_date:desc");
    const oldest = new URL(buildOpenAlexUrl({ FromDate: "2026-10-01", OldestFirst: true }));
    expect(oldest.searchParams.get("sort")).toBe("publication_date:asc");
  });

  it("REQ-DATA-001: sends the API key as a bearer token, not in the URL", async () => {
    const headersSeen: Array<Record<string, string>> = [];
    const fetchFn: FetchFn = (_input, init) => {
      headersSeen.push((init?.headers ?? {}) as Record<string, string>);
      return Promise.resolve(Response.json({ results: [], meta: { next_cursor: null } }));
    };
    await fetchOpenAlexPage(
      { FromDate: "2026-09-29", ApiKey: OPENALEX_KEY },
      { Fetch: fetchFn, Backoff: backoff },
    );
    expect(headersSeen[0]).toEqual({
      accept: "application/json",
      authorization: `Bearer ${OPENALEX_KEY}`,
    });
  });

  it("REQ-NFR-021: refuses a response larger than the configured cap", async () => {
    const fetchFn: FetchFn = () =>
      Promise.resolve(Response.json({ results: [], meta: { next_cursor: "x".repeat(200) } }));
    await expect(
      fetchOpenAlexPage(
        { FromDate: "2026-09-29" },
        { Fetch: fetchFn, Backoff: backoff, MaxResponseBytes: 100 },
      ),
    ).rejects.toThrow(/larger than 100 bytes/u);
  });

  it("REQ-DATA-001: omits Authorization when there is no key", async () => {
    const headersSeen: Array<Record<string, string>> = [];
    const fetchFn: FetchFn = (_input, init) => {
      headersSeen.push((init?.headers ?? {}) as Record<string, string>);
      return Promise.resolve(Response.json({ results: [], meta: { next_cursor: null } }));
    };
    await fetchOpenAlexPage({ FromDate: "2026-09-29" }, { Fetch: fetchFn, Backoff: backoff });
    expect(headersSeen[0]).toEqual({ accept: "application/json" });
  });

  it("REQ-DATA-001: returns the works and the next cursor, null on the last page", async () => {
    const pages = [
      { results: [{ id: "https://openalex.org/W1" }], meta: { next_cursor: "abc" } },
      { results: [{ id: "https://openalex.org/W2" }], meta: { next_cursor: null } },
    ];
    const requested: string[] = [];
    const fetchFn: FetchFn = (input) => {
      requested.push(input);
      return Promise.resolve(Response.json(pages.shift()));
    };
    const deps = { Fetch: fetchFn, Backoff: backoff };

    const first = await fetchOpenAlexPage({ FromDate: "2026-09-29" }, deps);
    expect(first.NextCursor).toBe("abc");
    const second = await fetchOpenAlexPage({ FromDate: "2026-09-29", Cursor: "abc" }, deps);
    expect(second.NextCursor).toBeNull();
    expect(new URL(requested[1] as string).searchParams.get("cursor")).toBe("abc");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("REQ-DATA-001: retries a rate-limited page and then succeeds", async () => {
    const responses = [
      new Response("", { status: 429 }),
      Response.json({ results: [], meta: { next_cursor: null } }),
    ];
    const fetchFn: FetchFn = () => Promise.resolve(responses.shift() as Response);
    const page = await fetchOpenAlexPage(
      { FromDate: "2026-09-29" },
      { Fetch: fetchFn, Backoff: backoff },
    );
    expect(page.Works).toEqual([]);
  });
});

describe("REQ-DATA-001: OpenAlex client on a recorded empty page", () => {
  it("REQ-DATA-001: an empty page has no works and no next cursor, so paging stops", async () => {
    const body = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../../fixtures/openalex/page-empty.json"),
      "utf8",
    );
    const fetchFn: FetchFn = () => Promise.resolve(new Response(body));

    const page = await fetchOpenAlexPage(
      { FromDate: "2026-10-01" },
      { Fetch: fetchFn, Backoff: backoff },
    );

    expect(page).toEqual({ Works: [], NextCursor: null });
  });
});

describe("REQ-DATA-008: the retraction check asks OpenAlex for retracted works (ADR 0112)", () => {
  it("REQ-DATA-008: the filter keeps the ingestion scope, adds is_retracted:true, and pages by number", () => {
    const url = new URL(
      buildOpenAlexUrl({
        FromDate: "2026-10-15",
        ToDate: "2026-11-14",
        SubfieldIds: ["1702"],
        WorkTypes: ["article"],
        RequireAbstract: true,
        Retracted: true,
        Page: 2,
      }),
    );
    expect(url.searchParams.get("filter")).toBe(
      "from_publication_date:2026-10-15,to_publication_date:2026-11-14,language:en,primary_topic.subfield.id:1702,type:article,has_abstract:true,is_retracted:true",
    );
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.has("cursor")).toBe(false);
  });
});

describe("REQ-NFR-021: an OpenAlex page is parsed with a schema before use (AC14)", () => {
  const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../../fixtures/openalex");

  it("REQ-NFR-021: every recorded OpenAlex fixture matches the schema", () => {
    for (const name of ["page-empty.json", "page-retracted.json"]) {
      const page = parseOpenAlexPage(readFileSync(join(fixtures, name), "utf8"));
      expect(page.Rejected).toBeUndefined();
    }
    for (const name of ["work-complete.json", "work-no-abstract.json", "work-retracted.json"]) {
      const work: unknown = JSON.parse(readFileSync(join(fixtures, name), "utf8"));
      expect(OpenAlexWorkSchema.safeParse(work).success).toBe(true);
    }
  });

  it("REQ-NFR-021: accepts the nulls OpenAlex sends for absent values", () => {
    const page = parseOpenAlexPage(
      JSON.stringify({
        results: [
          {
            id: "https://openalex.org/W1",
            title: null,
            primary_topic: null,
            primary_location: null,
            authorships: [{ author: { id: null, display_name: null, orcid: null } }],
          },
        ],
        meta: { next_cursor: null },
      }),
    );
    expect(page.Works).toHaveLength(1);
    expect(page.Rejected).toBeUndefined();
  });

  it("REQ-NFR-021: rejects one malformed work alone, by field path and never by value", () => {
    const page = parseOpenAlexPage(
      JSON.stringify({
        results: [
          { id: "https://openalex.org/W1" },
          { id: "https://openalex.org/W2", authorships: "SECRET-VALUE", cited_by_count: -1 },
          { title: "no id" },
          "not an object",
        ],
        meta: { next_cursor: "next" },
      }),
    );
    expect(page.Works.map((work) => work.id)).toEqual(["https://openalex.org/W1"]);
    expect(page.NextCursor).toBe("next");
    expect(page.Rejected?.map((item) => item.SourceId)).toEqual([
      "https://openalex.org/W2",
      null,
      null,
    ]);
    const reason = page.Rejected?.[0]?.Reason ?? "";
    expect(reason).toMatch(/authorships/u);
    expect(reason).toMatch(/cited_by_count/u);
    expect(reason).not.toContain("SECRET-VALUE");
  });

  it("REQ-NFR-021: a page that is not JSON or not of the page shape fails as a whole", () => {
    expect(() => parseOpenAlexPage("<html>busy</html>")).toThrow(OpenAlexResponseError);
    expect(() => parseOpenAlexPage(JSON.stringify({ results: { id: "W1" } }))).toThrow(
      /unexpected shape \(results: invalid_type\)/u,
    );
    expect(() => parseOpenAlexPage(JSON.stringify({ meta: { next_cursor: 7 } }))).toThrow(
      OpenAlexResponseError,
    );
  });
});
