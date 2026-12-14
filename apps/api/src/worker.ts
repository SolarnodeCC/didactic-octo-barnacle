import { authConfig, type AuthVars } from "./auth/config.js";
import { AuthLimiter } from "./auth/limiter-object.js";
import { type RateLimiter } from "./auth/limits.js";
import { resendMailer } from "./auth/mail.js";
import { handleAuth, isAuthPath, type AuthDeps } from "./auth/routes.js";
import { handleDataRequest, isDataPath } from "./data/routes.js";
import { type SqlDatabase } from "./sql.js";

export { AuthLimiter };

/** The `AUTH_LIMITER` binding: one `AuthLimiter` object per limit key (ADR 0017). */
type LimiterNamespace = { getByName(name: string): RateLimiter };

/** Bindings of apps/api/wrangler.toml. `RESEND_API_KEY` is a secret, never a variable. */
export type Env = AuthVars & {
  DB: SqlDatabase;
  ENVIRONMENT: string;
  AUTH_LIMITER: LimiterNamespace;
  /** The origin of the site, such as `https://wispel.cc`; the request's origin when unset. */
  SITE_ORIGIN?: string;
  AUTH_MAIL_FROM?: string;
  RESEND_API_KEY?: string;
  /** The signing secret of the Resend webhook; a secret, never a variable (ADR 0154). */
  RESEND_WEBHOOK_SECRET?: string;
};

type ExecutionContextLike = { waitUntil(task: Promise<unknown>): void };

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
    Mailer: apiKey && from ? resendMailer({ ApiKey: apiKey, From: from, Fetch: fetch }) : null,
    WebhookSecret: env.RESEND_WEBHOOK_SECRET?.trim() || null,
    SiteOrigin: env.SITE_ORIGIN?.trim() || new URL(request.url).origin,
    Now: () => Date.now(),
    NewId: () => crypto.randomUUID(),
    Defer: (task) => ctx.waitUntil(task),
    Log: (event, fields) => console.log(JSON.stringify({ Event: event, ...fields })),
  };
}

/**
 * The data API Worker: the auth and admin routes (ADR 0018, ADR 0153) and the data API for signed-in
 * users (ADR 0155). Local and preview only until the staging decision (OQ-035).
 */
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContextLike): Promise<Response> {
    if (isAuthPath(new URL(request.url).pathname)) {
      return handleAuth(request, authDeps(env, ctx, request));
    }
    if (isDataPath(new URL(request.url).pathname)) {
      return handleDataRequest(request, authDeps(env, ctx, request));
    }
    return Promise.resolve(new Response(null, { status: 404 }));
  },
};
