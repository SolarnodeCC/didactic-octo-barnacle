import {
  ConfirmGoldenCaseRequestSchema,
  CalibrationOrderRequestSchema,
  CreateCalibrationSetRequestSchema,
  RecordVerdictRequestSchema,
  REVIEW_DAILY_SAMPLE_DEFAULT,
  ReviewListQuerySchema,
  ReviewQueueQuerySchema,
  UndoVerdictRequestSchema,
} from "@roi/models";

import { ACCESS_HEADER, type AccessIdentity } from "./access.js";
import {
  calibrationReportFor,
  calibrationScores,
  calibrationSetFile,
  createCalibrationSet,
  finishCalibrationSet,
  getCalibrationSet,
  listCalibrationSets,
  saveCalibrationOrder,
  type CalibrationResult,
} from "./calibration.js";
import { errorResponse, json, jsonLines, sameOrigin } from "./http.js";
import { confirmGoldenCase, getGoldenCase, withdrawGoldenCase } from "./golden-cases.js";
import { buildGoldenDraft } from "./golden-draft.js";
import { getCases, judgeAgreement } from "./cases.js";
import { getQueue } from "./queue.js";
import { type SqlDatabase } from "./sql.js";
import {
  CursorError,
  exportVerdicts,
  getPublication,
  listPublications,
  recordVerdict,
  reviewInsights,
  reviewStats,
  undoVerdict,
} from "./store.js";

/**
 * The API of the owner review tool under `/api/review/` (ADR 0116). Every request is
 * authenticated first (REQ-REV-005); writes also need a same-origin `Origin` (REQ-NFR-014).
 */

export type Authenticator = (token: string | null) => Promise<AccessIdentity | null>;

export type AppDeps = {
  Db: SqlDatabase;
  /** Null while Access is not configured: every request is then refused. */
  Authenticate: Authenticator | null;
  NewId: () => string;
  Now: () => string;
  /** Publications in the daily review sample (REQ-REV-006). */
  SampleSize?: number;
};

const PUBLICATION_PATH = /^\/api\/review\/publications\/([^/]+)$/u;
const DRAFT_PATH = /^\/api\/review\/publications\/([^/]+)\/golden-draft$/u;
const GOLDEN_CASE_PATH = /^\/api\/review\/publications\/([^/]+)\/golden-case$/u;
const ENTRY_NUMBER = /^\d{1,3}$/u;
const BODY_LIMIT = 16 * 1024;
/** An order lists up to 200 opportunities, so its body may be larger. */
const ORDER_BODY_LIMIT = 64 * 1024;
const CALIBRATION_SETS = "/api/review/calibration/sets";
const CALIBRATION_SET_PATH =
  /^\/api\/review\/calibration\/sets\/([^/]+)(?:\/(order|finish|set-file|scores|report))?$/u;

/** Query parameters, with the camel-case keys of the URL mapped to the schema's keys. */
function listQuery(url: URL): Record<string, string> {
  const names: Record<string, string> = {
    accepted: "Accepted",
    reason: "Reason",
    reviewed: "Reviewed",
    promptVersion: "PromptVersion",
    agentOutput: "AgentOutput",
    day: "Day",
    cursor: "Cursor",
    limit: "Limit",
  };
  const query: Record<string, string> = {};
  for (const [key, value] of url.searchParams) {
    const name = names[key] ?? key;
    if (value !== "") {
      query[name] = value;
    }
  }
  return query;
}

async function readJson(request: Request, limit = BODY_LIMIT): Promise<unknown> {
  const text = await request.text();
  if (text.length > limit) {
    throw new SyntaxError("body too large");
  }
  return JSON.parse(text) as unknown;
}

export async function handleApi(request: Request, deps: AppDeps): Promise<Response> {
  if (!deps.Authenticate) {
    return errorResponse("not-configured", "Access is not configured for this environment");
  }
  const identity = await deps.Authenticate(request.headers.get(ACCESS_HEADER));
  if (!identity) {
    return errorResponse("unauthorized", "a valid Cloudflare Access token is required");
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/u, "");
  const method = request.method;

  if (path === "/api/review/publications") {
    if (method !== "GET") return errorResponse("method-not-allowed", "use GET");
    const parsed = ReviewListQuerySchema.safeParse(listQuery(url));
    if (!parsed.success) {
      return errorResponse("validation", parsed.error.issues.map((i) => i.message).join("; "));
    }
    try {
      return json(await listPublications(deps.Db, parsed.data));
    } catch (error) {
      if (error instanceof CursorError) return errorResponse("validation", error.message);
      throw error;
    }
  }

  const draft = DRAFT_PATH.exec(path);
  if (draft) {
    if (method !== "GET") return errorResponse("method-not-allowed", "use GET");
    const triage = url.searchParams.get("triage") ?? "";
    const extraction = url.searchParams.get("extraction") ?? "";
    if (!ENTRY_NUMBER.test(triage) || !ENTRY_NUMBER.test(extraction)) {
      return errorResponse("validation", "triage and extraction must be entry numbers of 1 to 999");
    }
    const detail = await getPublication(deps.Db, decodeURIComponent(draft[1] as string));
    if (!detail) return errorResponse("not-found", "no triaged publication with this ID");
    const result = buildGoldenDraft(detail, +triage, +extraction, deps.Now().slice(0, 10));
    return result.Kind === "draft"
      ? json({ Files: result.Files })
      : errorResponse("validation", result.Problems.join("; "));
  }

  const goldenCase = GOLDEN_CASE_PATH.exec(path);
  if (goldenCase) {
    return handleGoldenCase(
      request,
      decodeURIComponent(goldenCase[1] ?? ""),
      deps,
      identity.Subject,
    );
  }

  const match = PUBLICATION_PATH.exec(path);
  if (match) {
    if (method !== "GET") return errorResponse("method-not-allowed", "use GET");
    const detail = await getPublication(deps.Db, decodeURIComponent(match[1] as string));
    return detail
      ? json(detail)
      : errorResponse("not-found", "no triaged publication with this ID");
  }

  if (path === "/api/review/verdicts" || path === "/api/review/undo") {
    if (method !== "POST") return errorResponse("method-not-allowed", "use POST");
    if (!sameOrigin(request)) {
      return errorResponse("forbidden", "the Origin header must match this site");
    }
    let body: unknown;
    try {
      body = await readJson(request);
    } catch {
      return errorResponse("validation", "the body must be a JSON object of at most 16 KiB");
    }
    if (path === "/api/review/undo") {
      const undo = UndoVerdictRequestSchema.safeParse(body);
      if (!undo.success) {
        return errorResponse("validation", undo.error.issues.map((i) => i.message).join("; "));
      }
      const undone = await undoVerdict(deps, undo.data.TargetKind, undo.data.TargetId);
      return undone ? json(undone) : errorResponse("not-found", "no verdict to undo");
    }
    const parsed = RecordVerdictRequestSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse("validation", parsed.error.issues.map((i) => i.message).join("; "));
    }
    const result = await recordVerdict(deps, parsed.data, identity.Subject);
    if (result.Kind === "not-found") {
      return errorResponse("not-found", `no ${parsed.data.TargetKind} with this ID`);
    }
    if (result.Kind === "invalid") {
      return errorResponse("validation", result.Message);
    }
    return json(result.Current, 201);
  }

  if (path === CALIBRATION_SETS || CALIBRATION_SET_PATH.test(path)) {
    return handleCalibration(request, path, url, deps, identity.Subject);
  }

  if (path === "/api/review/queue") {
    if (method !== "GET") return errorResponse("method-not-allowed", "use GET");
    const day = url.searchParams.get("day");
    const parsed = ReviewQueueQuerySchema.safeParse(day ? { Day: day } : {});
    if (!parsed.success) {
      return errorResponse("validation", "day must be YYYY-MM-DD");
    }
    return json(
      await getQueue(deps.Db, {
        Day: parsed.data.Day,
        Size: deps.SampleSize ?? REVIEW_DAILY_SAMPLE_DEFAULT,
        Now: deps.Now(),
      }),
    );
  }

  if (path === "/api/review/cases") {
    if (method !== "GET") return errorResponse("method-not-allowed", "use GET");
    const day = url.searchParams.get("day");
    const parsed = ReviewQueueQuerySchema.safeParse(day ? { Day: day } : {});
    if (!parsed.success) {
      return errorResponse("validation", "day must be YYYY-MM-DD");
    }
    return json(await getCases(deps.Db, parsed.data.Day));
  }

  if (path === "/api/review/stats") {
    if (method !== "GET") return errorResponse("method-not-allowed", "use GET");
    return json({ Rows: await reviewStats(deps.Db) });
  }

  if (path === "/api/review/insights") {
    if (method !== "GET") return errorResponse("method-not-allowed", "use GET");
    const [insights, judge] = await Promise.all([reviewInsights(deps.Db), judgeAgreement(deps.Db)]);
    return json({ ...insights, Judge: judge });
  }

  if (path === "/api/review/export") {
    if (method !== "GET") return errorResponse("method-not-allowed", "use GET");
    return jsonLines(await exportVerdicts(deps.Db), "review-verdicts.jsonl");
  }

  return errorResponse("not-found", "no such route");
}

/** Reads, confirms, or withdraws the golden case of one publication (REQ-REV-016, ADR 0211). */
async function handleGoldenCase(
  request: Request,
  publicationId: string,
  deps: AppDeps,
  subject: string,
): Promise<Response> {
  const method = request.method;
  if (method !== "GET" && method !== "POST" && method !== "DELETE") {
    return errorResponse("method-not-allowed", "use GET, POST, or DELETE");
  }
  if (method !== "GET" && !sameOrigin(request)) {
    return errorResponse("forbidden", "the Origin header must match this site");
  }
  if (method === "DELETE" && !(await withdrawGoldenCase(deps.Db, publicationId))) {
    return errorResponse("not-found", "no confirmation to withdraw");
  }
  if (method === "POST") {
    let body: unknown;
    try {
      body = await readJson(request);
    } catch {
      return errorResponse("validation", "the body must be a JSON object of at most 16 KiB");
    }
    const parsed = ConfirmGoldenCaseRequestSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse("validation", parsed.error.issues.map((i) => i.message).join("; "));
    }
    const result = await confirmGoldenCase(deps, publicationId, parsed.data, subject);
    if (result.Kind === "conflict") return errorResponse("conflict", result.Message);
    if (result.Kind === "invalid") return errorResponse("validation", result.Message);
    // A missing publication is answered by the read below.
  }
  const view = await getGoldenCase(deps.Db, publicationId);
  return view
    ? json(view, method === "POST" ? 201 : 200)
    : errorResponse("not-found", "no triaged publication with this ID");
}

/** A calibration result as a response: the value, or the error it names. */
function respond<T>(result: CalibrationResult<T>, ok: (value: T) => Response): Response {
  switch (result.Kind) {
    case "ok":
      return ok(result.Value);
    case "not-found":
      return errorResponse("not-found", "no calibration set with this ID");
    case "conflict":
      return errorResponse("conflict", result.Message);
    case "invalid":
      return errorResponse("validation", result.Message);
  }
}

/** A JSON file download, for the set and score files of a finished calibration set. */
function jsonFile(body: unknown, filename: string): Response {
  const response = json(body);
  response.headers.set("Content-Disposition", `attachment; filename="${filename}"`);
  return response;
}

/**
 * The blind calibration ranking (REQ-SCORE-006, ADR 0152). Reads of an open set carry no score;
 * the score file and the report answer only for a finished set.
 */
async function handleCalibration(
  request: Request,
  path: string,
  url: URL,
  deps: AppDeps,
  subject: string,
): Promise<Response> {
  const method = request.method;
  const isWrite = method === "POST";
  if (isWrite && !sameOrigin(request)) {
    return errorResponse("forbidden", "the Origin header must match this site");
  }

  if (path === CALIBRATION_SETS) {
    if (method === "GET") return json(await listCalibrationSets(deps.Db));
    if (!isWrite) return errorResponse("method-not-allowed", "use GET or POST");
    let body: unknown;
    try {
      body = await readJson(request);
    } catch {
      return errorResponse("validation", "the body must be a JSON object of at most 16 KiB");
    }
    const parsed = CreateCalibrationSetRequestSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse("validation", parsed.error.issues.map((i) => i.message).join("; "));
    }
    return respond(await createCalibrationSet(deps, subject, parsed.data.Size), (set) =>
      json(set, 201),
    );
  }

  const match = CALIBRATION_SET_PATH.exec(path);
  const id = decodeURIComponent(match?.[1] ?? "");
  const action = match?.[2];

  if (action === "order" || action === "finish") {
    if (!isWrite) return errorResponse("method-not-allowed", "use POST");
    if (action === "finish") {
      return respond(await finishCalibrationSet(deps, id), (set) => json(set));
    }
    let body: unknown;
    try {
      body = await readJson(request, ORDER_BODY_LIMIT);
    } catch {
      return errorResponse("validation", "the body must be a JSON object of at most 64 KiB");
    }
    const parsed = CalibrationOrderRequestSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse("validation", parsed.error.issues.map((i) => i.message).join("; "));
    }
    return respond(await saveCalibrationOrder(deps.Db, id, parsed.data), () =>
      json({ Saved: true }),
    );
  }

  if (method !== "GET") return errorResponse("method-not-allowed", "use GET");
  if (action === "set-file") {
    return respond(await calibrationSetFile(deps.Db, id), (file) =>
      jsonFile(file, `${file.SetId}.json`),
    );
  }
  if (action === "scores") {
    return respond(await calibrationScores(deps.Db, id), (scores) =>
      jsonFile({ Scores: scores }, `cal-${id}.scores.json`),
    );
  }
  if (action === "report") {
    const model = url.searchParams.get("model");
    return respond(await calibrationReportFor(deps.Db, id, model || null), (report) =>
      json(report),
    );
  }
  const view = await getCalibrationSet(deps.Db, id);
  return view ? json(view) : errorResponse("not-found", "no calibration set with this ID");
}
