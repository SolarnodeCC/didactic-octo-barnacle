import {
  DecisionFilterSchema,
  IndustrySchema,
  ReviewStateSchema,
  ScoreBandSchema,
} from "@roi/models";

/**
 * The filters of the opportunity list as the URL carries them (REQ-DASH-002 AC2): a view can be
 * shared. A filter with several values repeats in the URL (`band=High&band=Exceptional`) and
 * goes to the API as one comma-separated value.
 */

export type SearchParams = Record<string, string | string[] | undefined>;

export const INDUSTRIES = IndustrySchema.options;
export const BANDS = ScoreBandSchema.options;
export const REVIEW_STATES = ReviewStateSchema.options;
export const DECISIONS = DecisionFilterSchema.options;

export type ListFilters = {
  Industry: string[];
  Band: string[];
  ReviewState: string[];
  DecisionStatus: string[];
  PublishedFrom: string | null;
  PublishedTo: string | null;
  Query: string | null;
  /** Set when the URL has a query outside 3 to 300 characters; `Query` is then null (REQ-DASH-015 AC3). */
  QueryInvalid: boolean;
  Cursor: string | null;
};

function values(params: SearchParams, key: string, allowed: readonly string[]): string[] {
  const raw = params[key];
  const list = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const split = list.flatMap((value) => value.split(","));
  return [...new Set(split.filter((value) => allowed.includes(value)))];
}

function single(params: SearchParams, key: string, pattern: RegExp, max: number): string | null {
  const raw = params[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max && pattern.test(trimmed) ? trimmed : null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const ANY = /^[\s\S]*$/u;

/** The filters of a page URL; values the API would refuse are dropped. */
export function parseFilters(params: SearchParams): ListFilters {
  return {
    Industry: values(params, "industry", INDUSTRIES),
    Band: values(params, "band", BANDS),
    ReviewState: values(params, "reviewState", REVIEW_STATES),
    DecisionStatus: values(params, "decisionStatus", DECISIONS),
    PublishedFrom: single(params, "publishedFrom", DATE, 10),
    PublishedTo: single(params, "publishedTo", DATE, 10),
    Query: searchQuery(params),
    QueryInvalid: rawQuery(params).length > 0 && searchQuery(params) === null,
    Cursor: single(params, "cursor", ANY, 500),
  };
}

function rawQuery(params: SearchParams): string {
  const raw = params.q;
  return (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
}

/** The search query when it has 3 to 300 characters, the bounds of REQ-API-006 AC1. */
function searchQuery(params: SearchParams): string | null {
  const query = rawQuery(params);
  return query.length >= 3 && query.length <= 300 ? query : null;
}

/** True when the list is searched by meaning (REQ-API-006): a query of 3 to 300 characters. */
export function isSearch(filters: ListFilters): boolean {
  return filters.Query !== null;
}

function query(filters: ListFilters, cursor: string | null, joined: boolean): URLSearchParams {
  const params = new URLSearchParams();
  const lists: [string, string[]][] = [
    ["industry", filters.Industry],
    ["band", filters.Band],
    ["reviewState", filters.ReviewState],
    ["decisionStatus", filters.DecisionStatus],
  ];
  for (const [key, list] of lists) {
    if (list.length === 0) continue;
    if (joined) params.set(key, list.join(","));
    else for (const value of list) params.append(key, value);
  }
  if (filters.PublishedFrom !== null) params.set("publishedFrom", filters.PublishedFrom);
  if (filters.PublishedTo !== null) params.set("publishedTo", filters.PublishedTo);
  if (filters.Query !== null) params.set("q", filters.Query);
  if (cursor !== null) params.set("cursor", cursor);
  return params;
}

/** The data API path for these filters (REQ-API-001, REQ-API-006). */
export function apiListPath(filters: ListFilters): string {
  const path = isSearch(filters) ? "/api/v1/opportunities/search" : "/api/v1/opportunities";
  const search = query(filters, filters.Cursor, true).toString();
  return search === "" ? path : `${path}?${search}`;
}

/** The data API path of the priority matrix: the list filters, without a query or a page. */
export function apiMatrixPath(filters: ListFilters): string {
  const search = query({ ...filters, Query: null }, null, true).toString();
  return search === "" ? "/api/v1/matrix" : `/api/v1/matrix?${search}`;
}

/** The dashboard URL of the same view at another page (REQ-DASH-002 AC3). */
export function pageHref(filters: ListFilters, cursor: string | null): string {
  const search = query(filters, cursor, false).toString();
  return search === "" ? "/opportunities" : `/opportunities?${search}`;
}

/** True when any filter or query is set, so the view can offer to clear them. */
export function hasFilters(filters: ListFilters): boolean {
  return query({ ...filters, Cursor: null }, null, false).toString() !== "";
}

/** The date range of the trends page (REQ-DASH-003 AC3), as months `YYYY-MM`. */
export type TrendsRange = { From: string | null; To: string | null };

const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/u;

export function parseTrendsRange(params: SearchParams): TrendsRange {
  return { From: single(params, "from", MONTH, 7), To: single(params, "to", MONTH, 7) };
}

export function apiTrendsPath(range: TrendsRange): string {
  const query = new URLSearchParams();
  if (range.From !== null) query.set("from", range.From);
  if (range.To !== null) query.set("to", range.To);
  const text = query.toString();
  return text === "" ? "/api/v1/trends" : `/api/v1/trends?${text}`;
}

/** The date range of the usage page (REQ-DASH-008); days the API would refuse are dropped. */
export type UsageRange = { From: string | null; To: string | null };

export function parseUsageRange(params: SearchParams): UsageRange {
  return { From: single(params, "from", DATE, 10), To: single(params, "to", DATE, 10) };
}

export function apiUsagePath(range: UsageRange): string {
  const query = new URLSearchParams();
  if (range.From !== null) query.set("from", range.From);
  if (range.To !== null) query.set("to", range.To);
  const text = query.toString();
  return text === "" ? "/admin/usage" : `/admin/usage?${text}`;
}
