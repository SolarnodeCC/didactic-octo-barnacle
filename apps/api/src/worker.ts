import { ACCESS_HEADER, accessRequired, type AccessEnv, verifyAccessToken } from "@roi/access";
import { type CallModelDeps } from "@roi/models";
import { type VectorIndex } from "@roi/vector-store";

import { authConfig, type AuthVars } from "./auth/config.js";
import { AuthLimiter } from "./auth/limiter-object.js";
import { type RateLimiter } from "./auth/limits.js";
import { resendMailer } from "./auth/mail.js";
import { type CandidateRuns, type ErasePort } from "./auth/deps.js";
import { createAuthorKeyHasher, type ErasureStore } from "./auth/erase.js";
import { type QueuePort, type ReplayQueues } from "./auth/replay.js";
import { handleAuth, isAuthPath, type AuthDeps } from "./auth/routes.js";
import { handleDataRequest, isDataPath, type DataDeps } from "./data/routes.js";
import { createE2eSearchPort } from "./data/e2e-search.js";
import { createSearchPort } from "./data/search-port.js";
import { type SqlDatabase } from "./sql.js";

export { AuthLimiter };

/** The `AUTH_LIMITER` binding: one `AuthLimiter` object per limit key (ADR 0017). */
type LimiterNamespace = { getByName(name: string): RateLimiter };

/** Bindings of apps/api/wrangler.toml. `RESEND_API_KEY` is a secret, never a variable. */
export type Env = AuthVars &
  AccessEnv & {
    DB: SqlDatabase;
    ENVIRONMENT: string;
    AUTH_LIMITER: LimiterNamespace;
    /** The origin of the site, such as `https://wispel.cc`; the request's origin when unset. */
    SITE_ORIGIN?: string;
    AUTH_MAIL_FROM?: string;
    RESEND_API_KEY?: string;
    /** The signing secret of the Resend webhook; a secret, never a variable (ADR 0154). */
    RESEND_WEBHOOK_SECRET?: string;
    /** Workers AI, through the AI Gateway `roi-<env>`; search is off without it (ADR 0157). */
    AI?: CallModelDeps["Ai"];
    /** The publication vectors, read by search only. */
    PUBLICATION_VECTORS?: VectorIndex;
    /** The candidate Workflow of the pipeline Worker, for admin reruns (ADR 0166). */
    CANDIDATE_WORKFLOW?: {
      create(options: { id: string; params: { PipelineRunId: string } }): Promise<unknown>;
    };
    /** The document bucket, which also holds the durable erasure list (REQ-NFR-016). */
    DOCUMENTS?: ErasureStore;
    /** Worker secret that keys the erasure list; never a variable (ADR 0031). */
    ERASURE_HASH_KEY?: string;
    PUBLICATION_QUEUE?: QueuePort;
    DOCUMENT_QUEUE?: QueuePort;
    TEXT_QUEUE?: QueuePort;
    MODEL_QUEUE?: QueuePort;
    EMBEDDING_QUEUE?: QueuePort;
  };

type ExecutionContextLike = { waitUntil(task: Promise<unknown>): void };

// Not `fetch` itself: calling it detached from the global scope fails in Workers.
const workerFetch: typeof fetch = (input, init) => fetch(input, init);

/** The dependencies of the auth and admin routes in the Workers runtime. */
export function authDeps(env: Env, ctx: ExecutionContextLike, request: Request): AuthDeps {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.AUTH_MAIL_FROM?.trim();
  return {
    Db: env.DB,
    Config: authConfig(env),
    Limiter: {
      hit: (key, limit) => env.AUTH_LIMITER.getByName(key).hit(key, limit),
      over: (key, limit) => env.AUTH_LIMITER.getByName(key).over(key, limit),
    },
    Mailer:
      apiKey && from ? resendMailer({ ApiKey: apiKey, From: from, Fetch: workerFetch }) : null,
    WebhookSecret: env.RESEND_WEBHOOK_SECRET?.trim() || null,
    SiteOrigin: env.SITE_ORIGIN?.trim() || new URL(request.url).origin,
    Now: () => Date.now(),
    NewId: () => crypto.randomUUID(),
    Defer: (task) => ctx.waitUntil(task),
    Log: (event, fields) => console.log(JSON.stringify({ Event: event, ...fields })),
    Access: accessRequired(env) ? (token) => verifyAccessToken(env, token) : null,
    Runs: candidateRuns(env),
    Queues: replayQueues(env),
    Erase: erasePort(env),
  };
}

function replayQueues(env: Env): ReplayQueues | null {
  if (
    env.PUBLICATION_QUEUE === undefined ||
    env.DOCUMENT_QUEUE === undefined ||
    env.TEXT_QUEUE === undefined ||
    env.MODEL_QUEUE === undefined ||
    env.EMBEDDING_QUEUE === undefined
  ) {
    return null;
  }
  return {
    Publication: env.PUBLICATION_QUEUE,
    Document: env.DOCUMENT_QUEUE,
    Text: env.TEXT_QUEUE,
    Model: env.MODEL_QUEUE,
    Embedding: env.EMBEDDING_QUEUE,
  };
}

function erasePort(env: Env): ErasePort | null {
  // Not trimmed: the pipeline keys the same HMAC with the raw secret, so the hashes must match.
  const key = env.ERASURE_HASH_KEY;
  if (env.DOCUMENTS === undefined || key === undefined || key.length < 32) return null;
  return { Documents: env.DOCUMENTS, HashAuthorId: createAuthorKeyHasher(key) };
}

function candidateRuns(env: Env): CandidateRuns | null {
  const workflow = env.CANDIDATE_WORKFLOW;
  if (workflow === undefined) return null;
  return {
    start: async (pipelineRunId) => {
      await workflow.create({ id: pipelineRunId, params: { PipelineRunId: pipelineRunId } });
    },
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The dependencies of the data routes: the auth ones and, where AI and vectors are bound, search. */
export function dataDeps(env: Env, ctx: ExecutionContextLike, request: Request): DataDeps {
  return {
    ...authDeps(env, ctx, request),
    Search:
      env.AI && env.PUBLICATION_VECTORS
        ? createSearchPort({
            Db: env.DB,
            Ai: env.AI,
            Index: env.PUBLICATION_VECTORS,
            GatewayId: `roi-${env.ENVIRONMENT}`,
            Now: () => new Date(),
            NewId: () => crypto.randomUUID(),
            Sleep: sleep,
          })
        : env.ENVIRONMENT === "e2e"
          ? createE2eSearchPort(env.DB)
          : null,
  };
}

/** The provider webhook is signed by Resend, which cannot complete an Access login. */
const WEBHOOK_PATH = "/auth/webhooks/resend";

/**
 * On staging every API request needs a valid Access JWT, except the provider webhook
 * (REQ-NFR-007 AC5). Unconfigured Access refuses every other request. Local, preview, and e2e
 * keep invitation sign-in and skip this gate.
 */
export async function refuseWithoutAccess(
  request: Request,
  env: AccessEnv,
): Promise<Response | null> {
  if (!accessRequired(env)) return null;
  const path = new URL(request.url).pathname.replace(/\/+$/u, "") || "/";
  if (path === WEBHOOK_PATH && request.method === "POST") return null;
  const identity = await verifyAccessToken(env, request.headers.get(ACCESS_HEADER));
  return identity === null ? new Response("Access denied", { status: 403 }) : null;
}

/**
 * The data API Worker: the auth and admin routes (ADR 0018, ADR 0153) and the data API for signed-in
 * users (ADR 0155). Staging has no public route; the dashboard forwards to this Worker (ADR 0182).
 * Staging still verifies the Access JWT on every request except the provider webhook, so a session
 * cookie alone is not enough if the Worker later gets a route or a second binding.
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContextLike): Promise<Response> {
    const refused = await refuseWithoutAccess(request, env);
    if (refused !== null) return refused;
    if (isAuthPath(new URL(request.url).pathname)) {
      return handleAuth(request, authDeps(env, ctx, request));
    }
    if (isDataPath(new URL(request.url).pathname)) {
      return handleDataRequest(request, dataDeps(env, ctx, request));
    }
    return new Response(null, { status: 404 });
  },
};
