import {
  CreateDecisionRequestSchema,
  CreateScoreReviewRequestSchema,
  ListOpportunitiesQuerySchema,
  OpportunityDetailViewSchema,
  ReadinessViewSchema,
  ScoreExplanationSchema,
  type ReadinessView,
  type ScoreExplanation,
} from "@roi/models";

import { type AuthDeps } from "../auth/deps.js";
import { fail, HEADERS, intact, iso, json, parse, readBody } from "../auth/http.js";
import { OrgScope } from "../auth/scoped.js";
import { authenticate } from "../auth/session.js";
import { InvalidStoredOpportunity, loadOpportunityDetail } from "../opportunity.js";
import { calibrationExport, InvalidStoredExportLine } from "./calibration-export.js";
import { createDecision, decisionPanel } from "./decisions.js";
import { decodeCursor, InvalidStoredListItem, listOpportunities } from "./list.js";
import { createReview, reviewPanel } from "./reviews.js";

/**
 * The data API (ADR 0018, ADR 0155, ADR 0156): `/api/v1/`, for signed-in users only. Every role
 * reads; analysts and admins review scores, record decisions, and export them for calibration
 * (REQ-NFR-012). A session of an invited person who has not created the account yet is refused.
 */

export const DATA_ROUTES: readonly {
  Method: string;
  Path: string;
  Roles: readonly ("viewer" | "analyst" | "admin")[];
}[] = [
  { Method: "GET", Path: "/api/v1/opportunities", Roles: ["viewer", "analyst", "admin"] },
  { Method: "GET", Path: "/api/v1/opportunities/:id", Roles: ["viewer", "analyst", "admin"] },
  { Method: "POST", Path: "/api/v1/opportunities/:id/reviews", Roles: ["analyst", "admin"] },
  { Method: "POST", Path: "/api/v1/opportunities/:id/status", Roles: ["analyst", "admin"] },
  { Method: "GET", Path: "/api/v1/calibration/export", Roles: ["analyst", "admin"] },
];

const OPPORTUNITY = /^\/api\/v1\/opportunities\/([A-Za-z0-9_-]{1,100})$/u;
const REVIEWS = /^\/api\/v1\/opportunities\/([A-Za-z0-9_-]{1,100})\/reviews$/u;
const STATUS = /^\/api\/v1\/opportunities\/([A-Za-z0-9_-]{1,100})\/status$/u;

/** Thrown when the stored explanation or readiness of a score does not match its contract. */
class InvalidStoredScoreDetail extends Error {}

type ScoreDetailRow = {
  current_score_id: string | null;
  explanation_json: string | null;
  readiness_json: string | null;
};

/**
 * The current score of an opportunity with its explanation and readiness (REQ-SCORE-004,
 * REQ-SCORE-008). A score of `placeholder-0` stored neither, so both are null there.
 */
async function currentScoreDetail(
  db: AuthDeps["Db"],
  opportunityId: string,
): Promise<{
  ScoreId: string | null;
  Explanation: ScoreExplanation | null;
  Readiness: ReadinessView | null;
}> {
  const row = await db
    .prepare(
      `SELECT o.current_score_id, s.explanation_json, s.readiness_json
       FROM opportunity o LEFT JOIN score s ON s.id = o.current_score_id WHERE o.id = ?`,
    )
    .bind(opportunityId)
    .first<ScoreDetailRow>();
  const stored = (text: string | null): unknown => {
    if (text === null) return null;
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && Object.keys(value).length === 0
      ? null
      : value;
  };
  const explanation = stored(row?.explanation_json ?? null);
  const readiness = stored(row?.readiness_json ?? null);
  const parsedExplanation =
    explanation === null ? null : ScoreExplanationSchema.safeParse(explanation);
  const parsedReadiness = readiness === null ? null : ReadinessViewSchema.safeParse(readiness);
  if (parsedExplanation?.success === false || parsedReadiness?.success === false) {
    throw new InvalidStoredScoreDetail(
      `the current score of opportunity ${opportunityId} does not match the detail contract`,
    );
  }
  return {
    ScoreId: row?.current_score_id ?? null,
    Explanation: parsedExplanation?.data ?? null,
    Readiness: parsedReadiness?.data ?? null,
  };
}

export function isDataPath(path: string): boolean {
  return path.startsWith("/api/");
}

export async function handleDataRequest(request: Request, deps: AuthDeps): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/u, "");
  const method = request.method;

  const principal = await authenticate(request, deps);
  if (principal === null) return fail("unauthorized", "sign in first");
  if (principal.Kind !== "user") return fail("forbidden", "create your account first");
  const scope = new OrgScope(deps.Db, principal.OrganizationId);

  try {
    if (path === "/api/v1/opportunities") {
      if (method !== "GET") return fail("method_not_allowed", "only GET is allowed here");
      const query = parse(ListOpportunitiesQuerySchema, Object.fromEntries(url.searchParams));
      if (query instanceof Response) return query;
      const cursor = query.cursor === undefined ? null : decodeCursor(query.cursor);
      if (query.cursor !== undefined && cursor === null) {
        return fail("validation_error", "the cursor is not valid");
      }
      return json(await listOpportunities(scope, query, cursor));
    }

    const detail = OPPORTUNITY.exec(path);
    if (detail !== null) {
      if (method !== "GET") return fail("method_not_allowed", "only GET is allowed here");
      const id = detail[1] ?? "";
      const opportunity = await loadOpportunityDetail(deps.Db, id);
      if (opportunity === null) return fail("not_found", "no such opportunity");
      const score = await currentScoreDetail(deps.Db, id);
      const view = OpportunityDetailViewSchema.parse({
        ...opportunity,
        ...score,
        Review: await reviewPanel(scope, id, score.ScoreId),
        Decision: await decisionPanel(scope, id),
      });
      return json(view);
    }

    const reviews = REVIEWS.exec(path);
    if (reviews !== null) {
      if (method !== "POST") return fail("method_not_allowed", "only POST is allowed here");
      const body = await readBody(request);
      if (body === null) return fail("validation_error", "the body must be JSON of at most 8 KiB");
      if (!intact(request, body, deps.SiteOrigin)) {
        return fail("forbidden", "the request failed the Origin or CSRF check");
      }
      if (principal.Role === "viewer") return fail("forbidden", "viewers cannot review scores");
      const parsed = parse(CreateScoreReviewRequestSchema, body.Fields);
      if (parsed instanceof Response) return parsed;
      const outcome = await createReview(
        scope,
        principal,
        reviews[1] ?? "",
        parsed,
        iso(deps.Now()),
        deps.NewId,
      );
      switch (outcome.Kind) {
        case "created":
          return json(outcome.Review, 201);
        case "unknown-opportunity":
          return fail("not_found", "no such opportunity");
        case "unknown-score":
          return fail("not_found", "no such score for this opportunity");
        case "not-current":
          return fail("conflict", "this score is no longer current; review the current one");
      }
    }

    const status = STATUS.exec(path);
    if (status !== null) {
      if (method !== "POST") return fail("method_not_allowed", "only POST is allowed here");
      const body = await readBody(request);
      if (body === null) return fail("validation_error", "the body must be JSON of at most 8 KiB");
      if (!intact(request, body, deps.SiteOrigin)) {
        return fail("forbidden", "the request failed the Origin or CSRF check");
      }
      if (principal.Role === "viewer") return fail("forbidden", "viewers cannot record decisions");
      const parsed = parse(CreateDecisionRequestSchema, body.Fields);
      if (parsed instanceof Response) return parsed;
      const outcome = await createDecision(
        scope,
        principal,
        status[1] ?? "",
        parsed,
        iso(deps.Now()),
        deps.NewId,
      );
      if (outcome.Kind === "unknown-opportunity") return fail("not_found", "no such opportunity");
      return json(outcome.Decision, 201);
    }

    if (path === "/api/v1/calibration/export") {
      if (method !== "GET") return fail("method_not_allowed", "only GET is allowed here");
      if (principal.Role === "viewer") return fail("forbidden", "viewers cannot export");
      const lines = await calibrationExport(scope);
      return new Response(lines.map((line) => `${JSON.stringify(line)}\n`).join(""), {
        status: 200,
        headers: {
          ...HEADERS,
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Content-Disposition": 'attachment; filename="calibration-export.jsonl"',
        },
      });
    }
  } catch (caught) {
    if (
      caught instanceof InvalidStoredOpportunity ||
      caught instanceof InvalidStoredListItem ||
      caught instanceof InvalidStoredScoreDetail ||
      caught instanceof InvalidStoredExportLine
    ) {
      deps.Log("api.invalid_stored_data", { Reason: caught.message });
      return fail("internal_error", "stored data does not match the contract");
    }
    throw caught;
  }
  return fail("not_found", "no such route");
}
