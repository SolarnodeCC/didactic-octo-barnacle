import {
  ActivateScoreModelRequestSchema,
  AdminRunResponseSchema,
  ApiErrorSchema,
  AuditResponseSchema,
  DsarResponseSchema,
  EraseAuthorRequestSchema,
  EraseAuthorResponseSchema,
  CalibrationExportLineSchema,
  CreateAccountRequestSchema,
  CreateDecisionRequestSchema,
  CreateInvitationRequestSchema,
  CreateScoreReviewRequestSchema,
  DATA_API_VERSION,
  DecisionViewSchema,
  HideOpportunityRequestSchema,
  HomeResponseSchema,
  InvitationViewSchema,
  InvitationsResponseSchema,
  ListOpportunitiesQuerySchema,
  MatrixQuerySchema,
  MatrixResponseSchema,
  MeResponseSchema,
  OpportunityDetailViewSchema,
  OpportunityListResponseSchema,
  OpportunitySearchResponseSchema,
  OpportunityVisibilitySchema,
  PipelineHealthSchema,
  RerunCandidateRequestSchema,
  RerunCandidateResponseSchema,
  ReplayQueueRequestSchema,
  ReplayQueueResponseSchema,
  RescoreRequestSchema,
  RescoreStartedResponseSchema,
  ScoreModelsResponseSchema,
  ScoreReviewViewSchema,
  SearchOpportunitiesQuerySchema,
  SessionsResponseSchema,
  SignInRequestSchema,
  TrendsQuerySchema,
  TrendsResponseSchema,
  UnhideOpportunityRequestSchema,
  UpdateMeRequestSchema,
  UpdateUserRequestSchema,
  UsageQuerySchema,
  UsageResponseSchema,
  UserViewSchema,
  UsersResponseSchema,
} from "@roi/models";
import { z } from "zod";

import { AUTH_ROUTES } from "./auth/routes.js";
import { DATA_ROUTES } from "./data/routes.js";

/**
 * The OpenAPI document of the auth, admin, and data routes (REQ-API-005 AC4, ADR 0175), built from
 * the schemas in `packages/models` and the route lists that gate dispatch. `apps/api/openapi.json`
 * is this document; a test fails when the two differ, so the committed file never drifts.
 */

type Body = { Schema: z.ZodType; MediaType?: string };
type Answer = { Status: number; Description: string; Body?: Body };

export type RouteDoc = {
  Summary: string;
  Query?: z.ZodObject;
  Request?: Body;
  Response: Answer;
};

const TokenResponseSchema = z.object({ Token: z.string() }).strict();
const MessageResponseSchema = z.object({ Message: z.string() }).strict();
const NextResponseSchema = z.object({ Next: z.string() }).strict();
const ReceivedResponseSchema = z.object({ Received: z.literal(true) }).strict();
const ActivatedResponseSchema = z.object({ Version: z.string(), Active: z.literal(true) }).strict();
const LinkFormSchema = z.object({ token: z.string(), csrf: z.string() });
const HTML = "text/html";

const ok = (Schema: z.ZodType, Description = "OK"): Answer => ({
  Status: 200,
  Description,
  Body: { Schema },
});
const created = (Schema: z.ZodType, Description = "Created"): Answer => ({
  Status: 201,
  Description,
  Body: { Schema },
});
const accepted = (Schema: z.ZodType, Description = "Accepted"): Answer => ({
  Status: 202,
  Description,
  Body: { Schema },
});
const noContent: Answer = { Status: 204, Description: "No content" };
const json = (Schema: z.ZodType): Body => ({ Schema });

/** One entry per route of `AUTH_ROUTES` and `DATA_ROUTES`, keyed `METHOD path`. */
export const ROUTE_DOCS: Readonly<Record<string, RouteDoc>> = {
  "GET /auth/csrf": {
    Summary: "Issue a CSRF token and its cookie",
    Response: ok(TokenResponseSchema),
  },
  "GET /auth/access": {
    Summary: "Start a session for the address Cloudflare Access verified; 404 where Access is off",
    Response: { Status: 303, Description: "Signed in; a redirect to the page to open next" },
  },
  "POST /auth/sign-in": {
    Summary: "Ask for a one-time sign-in link; the answer never says whether an account exists",
    Request: json(SignInRequestSchema),
    Response: accepted(MessageResponseSchema),
  },
  "GET /auth/link/continue": {
    Summary: "Show the Continue page of a sign-in or invitation link without consuming it",
    Response: {
      Status: 200,
      Description: "The Continue page",
      Body: { Schema: z.string(), MediaType: HTML },
    },
  },
  "POST /auth/link/continue": {
    Summary: "Consume a link and start a session",
    Request: { Schema: LinkFormSchema, MediaType: "application/x-www-form-urlencoded" },
    Response: ok(
      NextResponseSchema,
      "The page to open next; a form post gets a 303 redirect to it",
    ),
  },
  "POST /auth/account": {
    Summary: "Create the account of an invited person",
    Request: json(CreateAccountRequestSchema),
    Response: created(MeResponseSchema),
  },
  "POST /auth/sign-out": { Summary: "End this session", Response: noContent },
  "GET /auth/me": {
    Summary: "The signed-in user or invited person",
    Response: ok(MeResponseSchema),
  },
  "PATCH /auth/me": {
    Summary: "Change the name of the signed-in user",
    Request: json(UpdateMeRequestSchema),
    Response: ok(MeResponseSchema),
  },
  "DELETE /auth/me": { Summary: "Delete the signed-in user's account", Response: noContent },
  "GET /auth/me/sessions": {
    Summary: "The user's recent sessions",
    Response: ok(SessionsResponseSchema),
  },
  "POST /auth/me/sessions/revoke-others": {
    Summary: "End every session of the user but this one",
    Response: noContent,
  },
  "POST /auth/webhooks/resend": {
    Summary: "Delivery reports of Resend, signed by the provider",
    Request: json(z.record(z.string(), z.unknown())),
    Response: ok(ReceivedResponseSchema),
  },
  "GET /admin/invitations": {
    Summary: "The invitations of the organization",
    Response: ok(InvitationsResponseSchema),
  },
  "POST /admin/invitations": {
    Summary: "Invite a person by email",
    Request: json(CreateInvitationRequestSchema),
    Response: created(InvitationViewSchema),
  },
  "POST /admin/invitations/:id/resend": {
    Summary: "Send a pending invitation again with a new link",
    Response: ok(InvitationViewSchema),
  },
  "POST /admin/invitations/:id/revoke": {
    Summary: "Revoke a pending invitation",
    Response: ok(InvitationViewSchema),
  },
  "GET /admin/users": {
    Summary: "The users of the organization",
    Response: ok(UsersResponseSchema),
  },
  "PATCH /admin/users/:id": {
    Summary: "Change a user's role or deactivate the user",
    Request: json(UpdateUserRequestSchema),
    Response: ok(UserViewSchema),
  },
  "GET /admin/audit": { Summary: "The newest audit events", Response: ok(AuditResponseSchema) },
  "POST /admin/opportunities/:id/hide": {
    Summary: "Hide an opportunity from every user",
    Request: json(HideOpportunityRequestSchema),
    Response: ok(OpportunityVisibilitySchema),
  },
  "POST /admin/opportunities/:id/unhide": {
    Summary: "Show a hidden opportunity again",
    Request: json(UnhideOpportunityRequestSchema),
    Response: ok(OpportunityVisibilitySchema),
  },
  "POST /admin/candidates/:id/rerun": {
    Summary: "Rerun a candidate as a new pipeline run",
    Request: json(RerunCandidateRequestSchema),
    Response: accepted(RerunCandidateResponseSchema),
  },
  "GET /admin/usage": {
    Summary: "Model calls, tokens, and cost per day, step, and agent",
    Query: UsageQuerySchema,
    Response: ok(UsageResponseSchema),
  },
  "GET /admin/pipeline": { Summary: "Pipeline health", Response: ok(PipelineHealthSchema) },
  "GET /admin/score-models": {
    Summary: "The score models, their coverage, and the rescore jobs",
    Response: ok(ScoreModelsResponseSchema),
  },
  "PATCH /admin/score-models/active": {
    Summary: "Make a score model version active once it covers every scored opportunity",
    Request: json(ActivateScoreModelRequestSchema),
    Response: ok(ActivatedResponseSchema),
  },
  "POST /admin/opportunities/rescore": {
    Summary: "Start a rescore job under a score model version",
    Request: json(RescoreRequestSchema),
    Response: accepted(RescoreStartedResponseSchema),
  },
  "POST /admin/queue/replay": {
    Summary: "Replay a dead-lettered queue message",
    Request: json(ReplayQueueRequestSchema),
    Response: ok(ReplayQueueResponseSchema),
  },
  "GET /admin/dsar/:userId": {
    Summary: "The personal data of one user",
    Response: ok(DsarResponseSchema),
  },
  "POST /admin/authors/:id/erase": {
    Summary: "Erase an author's personal data",
    Request: json(EraseAuthorRequestSchema),
    Response: ok(EraseAuthorResponseSchema),
  },
  "GET /admin/runs/:id": {
    Summary: "One run and its stored report",
    Response: ok(AdminRunResponseSchema),
  },
  "GET /api/v1/opportunities": {
    Summary: "Ranked opportunities with filters and a cursor",
    Query: ListOpportunitiesQuerySchema,
    Response: ok(OpportunityListResponseSchema),
  },
  "GET /api/v1/opportunities/search": {
    Summary: "Opportunities ranked by the meaning of a query",
    Query: SearchOpportunitiesQuerySchema,
    Response: ok(OpportunitySearchResponseSchema),
  },
  "GET /api/v1/opportunities/:id": {
    Summary: "One opportunity with its explanation, readiness, review, and decision",
    Response: ok(OpportunityDetailViewSchema),
  },
  "GET /api/v1/opportunities/:id/brief": {
    Summary: "The print-ready brief of an opportunity",
    Response: {
      Status: 200,
      Description: "The brief",
      Body: { Schema: z.string(), MediaType: HTML },
    },
  },
  "POST /api/v1/opportunities/:id/reviews": {
    Summary: "Confirm or dispute the current score",
    Request: json(CreateScoreReviewRequestSchema),
    Response: created(ScoreReviewViewSchema),
  },
  "POST /api/v1/opportunities/:id/status": {
    Summary: "Record a decision status",
    Request: json(CreateDecisionRequestSchema),
    Response: created(DecisionViewSchema),
  },
  "GET /api/v1/home": { Summary: "The Home summary of the user", Response: ok(HomeResponseSchema) },
  "GET /api/v1/matrix": {
    Summary: "The points of the priority matrix",
    Query: MatrixQuerySchema,
    Response: ok(MatrixResponseSchema),
  },
  "GET /api/v1/trends": {
    Summary: "Opportunities per topic and month",
    Query: TrendsQuerySchema,
    Response: ok(TrendsResponseSchema),
  },
  "GET /api/v1/calibration/export": {
    Summary: "The calibration export, one JSON line per scored opportunity",
    Response: {
      Status: 200,
      Description: "Newline-delimited JSON; each line has this schema",
      Body: { Schema: CalibrationExportLineSchema, MediaType: "application/x-ndjson" },
    },
  },
};

type JsonObject = Record<string, unknown>;

function schemaOf(schema: z.ZodType, io: "input" | "output"): JsonObject {
  const converted: JsonObject = { ...z.toJSONSchema(schema, { io, unrepresentable: "any" }) };
  delete converted.$schema;
  return converted;
}

/** `/admin/users/:id` as `/admin/users/{id}`, with its path parameters. */
function openApiPath(path: string): { Path: string; Parameters: JsonObject[] } {
  const names = [...path.matchAll(/:([A-Za-z]+)/gu)].map((match) => match[1] ?? "");
  return {
    Path: path.replace(/:([A-Za-z]+)/gu, "{$1}"),
    Parameters: names.map((name) => ({
      name,
      in: "path",
      required: true,
      schema: { type: "string" },
    })),
  };
}

function queryParameters(query: z.ZodObject | undefined): JsonObject[] {
  if (query === undefined) return [];
  const converted = schemaOf(query, "input");
  const properties = z.record(z.string(), z.unknown()).parse(converted.properties ?? {});
  const required = new Set(z.array(z.string()).parse(converted.required ?? []));
  return Object.entries(properties).map(([name, schema]) => ({
    name,
    in: "query",
    required: required.has(name),
    schema,
  }));
}

function content(body: Body, io: "input" | "output"): JsonObject {
  return { [body.MediaType ?? "application/json"]: { schema: schemaOf(body.Schema, io) } };
}

function access(method: string, path: string): string {
  const auth = AUTH_ROUTES.find((route) => route.Method === method && route.Path === path);
  if (auth !== undefined) return auth.Access;
  const data = DATA_ROUTES.find((route) => route.Method === method && route.Path === path);
  return data === undefined ? "unknown" : data.Roles.join(", ");
}

/** The whole document, with keys in a stable order so the committed file only changes with the API. */
export function buildOpenApiDocument(): JsonObject {
  const paths: Record<string, Record<string, JsonObject>> = {};
  const routes = [...AUTH_ROUTES, ...DATA_ROUTES].map((route) => `${route.Method} ${route.Path}`);
  for (const key of [...routes].sort()) {
    const doc = ROUTE_DOCS[key];
    if (doc === undefined) throw new Error(`no OpenAPI entry for ${key}`);
    const [method = "", path = ""] = key.split(" ");
    const { Path, Parameters } = openApiPath(path);
    const responses: JsonObject = {
      [String(doc.Response.Status)]: {
        description: doc.Response.Description,
        ...(doc.Response.Body === undefined
          ? {}
          : { content: content(doc.Response.Body, "output") }),
      },
      default: {
        description: "An error in the shape of REQ-API-003",
        content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
      },
    };
    const parameters = [...Parameters, ...queryParameters(doc.Query)];
    paths[Path] = {
      ...paths[Path],
      [method.toLowerCase()]: {
        summary: doc.Summary,
        "x-access": access(method, path),
        ...(parameters.length === 0 ? {} : { parameters }),
        ...(doc.Request === undefined
          ? {}
          : { requestBody: { required: true, content: content(doc.Request, "input") } }),
        responses,
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Research Opportunity Intelligence API",
      version: DATA_API_VERSION,
      description:
        "Generated from packages/models by apps/api/src/openapi.ts. Every route needs a session cookie unless its x-access is public or provider; a state-changing request also needs the CSRF token in X-CSRF-Token and a same-site Origin.",
    },
    paths,
    components: { schemas: { ApiError: schemaOf(ApiErrorSchema, "output") } },
  };
}

/** The document as `apps/api/openapi.json` holds it. */
export function openApiText(): string {
  return `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`;
}
