import { describe, expect, it } from "vitest";
import {
  apiListPath,
  apiMatrixPath,
  apiTrendsPath,
  hasFilters,
  isSearch,
  pageHref,
  parseFilters,
  parseTrendsRange,
} from "./list-query";

describe("REQ-DASH-002: list filters in the URL", () => {
  it("REQ-DASH-002 AC2: reads all five filters and sends lists to the API comma-separated", () => {
    const filters = parseFilters({
      industry: "banking",
      band: ["High", "Exceptional"],
      reviewState: "unreviewed,disputed",
      decisionStatus: "pursued",
      publishedFrom: "2026-01-01",
      publishedTo: "2026-12-31",
    });
    expect(apiListPath(filters)).toBe(
      "/api/v1/opportunities?industry=banking&band=High%2CExceptional&reviewState=unreviewed%2Cdisputed&decisionStatus=pursued&publishedFrom=2026-01-01&publishedTo=2026-12-31",
    );
    expect(hasFilters(filters)).toBe(true);
  });

  it("REQ-DASH-002 AC2: drops values the API would refuse", () => {
    const filters = parseFilters({
      band: ["Huge", "High", "High"],
      industry: "<script>",
      publishedFrom: "yesterday",
      reviewState: "",
    });
    expect(filters.Band).toEqual(["High"]);
    expect(filters.Industry).toEqual([]);
    expect(filters.PublishedFrom).toBeNull();
    expect(apiListPath(filters)).toBe("/api/v1/opportunities?band=High");
    expect(hasFilters(parseFilters({}))).toBe(false);
  });

  it("REQ-DASH-002 AC3: the next page keeps the filters and adds the cursor", () => {
    const filters = parseFilters({ band: ["High", "Exceptional"], cursor: "abc" });
    expect(pageHref(filters, "next1")).toBe(
      "/opportunities?band=High&band=Exceptional&cursor=next1",
    );
    expect(pageHref(filters, null)).toBe("/opportunities?band=High&band=Exceptional");
    expect(apiListPath(filters)).toBe("/api/v1/opportunities?band=High%2CExceptional&cursor=abc");
  });

  it("REQ-API-006: a query of three characters or more searches by meaning", () => {
    expect(isSearch(parseFilters({ q: "ab" }))).toBe(false);
    const filters = parseFilters({ q: " focus time ", band: "High" });
    expect(isSearch(filters)).toBe(true);
    expect(apiListPath(filters)).toBe("/api/v1/opportunities/search?band=High&q=focus+time");
  });

  it("REQ-DASH-015 AC3: a query outside 3 to 300 characters is flagged and not sent", () => {
    for (const q of ["ab", " x ", "y".repeat(301)]) {
      const filters = parseFilters({ q, band: "High" });
      expect(filters.QueryInvalid).toBe(true);
      expect(filters.Query).toBeNull();
      expect(isSearch(filters)).toBe(false);
      expect(apiListPath(filters)).toBe("/api/v1/opportunities?band=High");
    }
    expect(parseFilters({ q: "y".repeat(300) }).QueryInvalid).toBe(false);
  });

  it("REQ-DASH-015 AC2: an empty query is the score ranking, with no message", () => {
    for (const params of [{}, { q: "" }, { q: "   " }]) {
      const filters = parseFilters(params);
      expect(filters.QueryInvalid).toBe(false);
      expect(isSearch(filters)).toBe(false);
    }
  });
});

describe("REQ-DASH-010 AC4: the matrix path", () => {
  it("REQ-DASH-010 AC4: sends the list filters without a query or a cursor", () => {
    const filters = parseFilters({ band: ["High", "Low"], q: "battery", cursor: "abc" });
    expect(apiMatrixPath(filters)).toBe("/api/v1/matrix?band=High%2CLow");
    expect(apiMatrixPath(parseFilters({}))).toBe("/api/v1/matrix");
  });
});

describe("REQ-DASH-003: the trends range in the URL", () => {
  it("REQ-DASH-003 AC3: reads months and drops values the API would refuse", () => {
    expect(parseTrendsRange({ from: "2026-01", to: ["2026-06", "2026-07"] })).toEqual({
      From: "2026-01",
      To: "2026-06",
    });
    expect(parseTrendsRange({ from: "2026-13", to: "2026-6" })).toEqual({ From: null, To: null });
    expect(apiTrendsPath({ From: "2026-01", To: null })).toBe("/api/v1/trends?from=2026-01");
    expect(apiTrendsPath({ From: null, To: null })).toBe("/api/v1/trends");
  });
});
