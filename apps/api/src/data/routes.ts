import {
  CreateScoreReviewRequestSchema,
  ListOpportunitiesQuerySchema,
  OpportunityDetailViewSchema,
} from "@roi/models";

import { type AuthDeps } from "../auth/deps.js";
import { fail, intact, iso, json, parse, readBody } from "../auth/http.js";
import { OrgScope } from "../auth/scoped.js";
import { authenticate } from "../auth/session.js";
import { InvalidStoredOpportunity, loadOpportunityDetail } from "../opportunity.js";
import { decodeCursor, InvalidStoredListItem, listOpportunities } from "./list.js";
import { createReview, reviewPanel } from "./reviews.js";

/**
 * The data API (ADR 0018, ADR 0155): `/api/v1/`, for signed-in users only. Every role reads;
 * analysts and admins review scores (REQ-NFR-012). A session of an invited person who has not
 * created the account yet is refused.
 */

export const DATA_ROUTES: readonly {
  Method: string;
  Path: string;
  Roles: readonly ("viewer" | "analyst" | "admin")[];
}[] = [
  { Method: "GET", Path: "/api/v1/opportunities", Roles: ["viewer", "analyst", "admin"] },
  { Method: "GET", Path: "/api/v1/opportunities/:id", Roles: ["viewer", "analyst", "admin"] },
  { Method: "POST", Path: "/api/v1/opportunities/:id/reviews", Roles: ["analyst", "admin"] },
];

const OPPORTUNITY = /^\/api\/v1\/opportunities\/([A-Za-z0-9_-]{1,100})$/u;
const REVIEWS = /^\/api\/v1\/opportunities\/([A-Za-z0-9_-]{1,100})\/reviews$/u;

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
      const current = await deps.Db.prepare("SELECT current_score_id FROM opportunity WHERE id = ?")
        .bind(id)
        .first<{ current_score_id: string | null }>();
      const scoreId = current?.current_score_id ?? null;
      const view = OpportunityDetailViewSchema.parse({
        ...opportunity,
        ScoreId: scoreId,
        Review: await reviewPanel(scope, id, scoreId),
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
  } catch (caught) {
    if (caught instanceof InvalidStoredOpportunity || caught instanceof InvalidStoredListItem) {
      deps.Log("api.invalid_stored_data", { Reason: caught.message });
      return fail("internal_error", "stored data does not match the contract");
    }
    throw caught;
  }
  return fail("not_found", "no such route");
}
