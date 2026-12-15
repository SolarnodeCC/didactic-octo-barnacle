import { describe, expect, it } from "vitest";
import {
  apiListPath,
  apiMatrixPath,
  hasFilters,
  isSearch,
  pageHref,
  parseFilters,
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
});

describe("REQ-DASH-010 AC4: the matrix path", () => {
  it("REQ-DASH-010 AC4: sends the list filters without a query or a cursor", () => {
    const filters = parseFilters({ band: ["High", "Low"], q: "battery", cursor: "abc" });
    expect(apiMatrixPath(filters)).toBe("/api/v1/matrix?band=High%2CLow");
    expect(apiMatrixPath(parseFilters({}))).toBe("/api/v1/matrix");
  });
});
