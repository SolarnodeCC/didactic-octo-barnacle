import type {
  CalibrationOrderRequest,
  CalibrationSetSummary,
  CalibrationSetView,
  CalibrationSetsResponse,
  ReviewCasesResponse,
  ReviewQueueResponse,
  ReviewTargetKind,
  CurrentVerdict,
  RecordVerdictRequest,
  ReviewDetailResponse,
  ReviewListResponse,
  ReviewInsightsResponse,
  ReviewStatsResponse,
  ConfirmGoldenCaseRequest,
  GoldenCaseResponse,
} from "@roi/models";
import type { CalibrationReport } from "@roi/scoring";

/** Calls of the review API. The Access cookie is sent by the browser; no token is handled here. */

export class ApiError extends Error {
  constructor(
    readonly Status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The message of an `{ Error: { Message } }` body, or the status line for any other shape. */
function errorMessage(body: unknown, statusLine: string): string {
  const error = typeof body === "object" && body !== null && "Error" in body ? body.Error : {};
  return typeof error === "object" &&
    error !== null &&
    "Message" in error &&
    typeof error.Message === "string"
    ? error.Message
    : statusLine;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", ...init });
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try {
      message = errorMessage(await response.json(), message);
    } catch {
      // Keep the status line: Access may answer with an HTML page.
    }
    throw new ApiError(response.status, message);
  }
  return (await response.json()) as T;
}

export type ListFilters = {
  accepted?: string;
  reason?: string;
  reviewed?: string;
  promptVersion?: string;
  agentOutput?: string;
  day?: string;
};

export function listPublications(
  filters: ListFilters,
  cursor?: string,
): Promise<ReviewListResponse> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  if (cursor) params.set("cursor", cursor);
  const query = params.toString();
  return request(`/api/review/publications${query ? `?${query}` : ""}`);
}

export function getPublication(id: string): Promise<ReviewDetailResponse> {
  return request(`/api/review/publications/${encodeURIComponent(id)}`);
}

function goldenCasePath(id: string): string {
  return `/api/review/publications/${encodeURIComponent(id)}/golden-case`;
}

export function getGoldenCase(id: string): Promise<GoldenCaseResponse> {
  return request(goldenCasePath(id));
}

export function confirmGoldenCase(
  id: string,
  body: ConfirmGoldenCaseRequest,
): Promise<GoldenCaseResponse> {
  return request(goldenCasePath(id), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function withdrawGoldenCase(id: string): Promise<GoldenCaseResponse> {
  return request(goldenCasePath(id), { method: "DELETE" });
}

export type GoldenDraftFile = { Path: string; Content: string };

export function getGoldenDraft(
  id: string,
  triage: string,
  extraction: string,
): Promise<{ Files: GoldenDraftFile[] }> {
  const query = new URLSearchParams({ triage, extraction });
  return request(`/api/review/publications/${encodeURIComponent(id)}/golden-draft?${query}`);
}

export function recordVerdict(body: RecordVerdictRequest): Promise<CurrentVerdict> {
  return request("/api/review/verdicts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function getStats(): Promise<ReviewStatsResponse> {
  return request("/api/review/stats");
}

export function getInsights(): Promise<ReviewInsightsResponse> {
  return request("/api/review/insights");
}

export function getCases(day?: string): Promise<ReviewCasesResponse> {
  return request(`/api/review/cases${day ? `?day=${encodeURIComponent(day)}` : ""}`);
}

export function getQueue(day?: string): Promise<ReviewQueueResponse> {
  return request(`/api/review/queue${day ? `?day=${encodeURIComponent(day)}` : ""}`);
}

export function undoVerdict(
  kind: ReviewTargetKind,
  id: string,
): Promise<{ Current: CurrentVerdict | null }> {
  return request("/api/review/undo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ TargetKind: kind, TargetId: id }),
  });
}

export const EXPORT_PATH = "/api/review/export";

const CALIBRATION = "/api/review/calibration/sets";

function calibrationPath(id: string, action?: string): string {
  return `${CALIBRATION}/${encodeURIComponent(id)}${action ? `/${action}` : ""}`;
}

function post<T>(path: string, body: unknown): Promise<T> {
  return request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function listCalibrationSets(): Promise<CalibrationSetsResponse> {
  return request(CALIBRATION);
}

export function drawCalibrationSet(size: number): Promise<CalibrationSetSummary> {
  return post(CALIBRATION, { Size: size });
}

export function getCalibrationSet(id: string): Promise<CalibrationSetView> {
  return request(calibrationPath(id));
}

export function saveCalibrationOrder(
  id: string,
  order: CalibrationOrderRequest,
): Promise<{ Saved: true }> {
  return post(calibrationPath(id, "order"), order);
}

export function finishCalibrationSet(id: string): Promise<CalibrationSetSummary> {
  return post(calibrationPath(id, "finish"), {});
}

export function getCalibrationReport(id: string): Promise<CalibrationReport> {
  return request(calibrationPath(id, "report"));
}

export function calibrationDownload(id: string, file: "set-file" | "scores"): string {
  return calibrationPath(id, file);
}
