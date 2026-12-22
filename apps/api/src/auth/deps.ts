import { type SqlDatabase } from "../sql.js";
import { type AccessCheck } from "./access-sign-in.js";
import { type AuthConfig } from "./config.js";
import { type AuthorKeyHasher, type ErasureStore } from "./erase.js";
import { type RateLimiter } from "./limits.js";
import { type Mailer } from "./mail.js";
import { type ReplayQueues } from "./replay.js";

/** Starts a candidate Workflow instance of the pipeline Worker for a stored pipeline run. */
export type CandidateRuns = { start(pipelineRunId: string): Promise<void> };

/** Author erasure of the admin API; null where the bucket or the key is missing. */
export type ErasePort = { Documents: ErasureStore; HashAuthorId: AuthorKeyHasher };

/** What the auth and admin routes need from the Worker; tests pass their own. */
export type AuthDeps = {
  Db: SqlDatabase;
  Config: AuthConfig;
  Limiter: RateLimiter;
  /** Null when email is not configured: links are then not sent, and that is logged. */
  Mailer: Mailer | null;
  /** The signing secret of the Resend webhook (`whsec_…`); null turns the webhook off. */
  WebhookSecret: string | null;
  /** The site's origin, for links in emails and the `Origin` check. */
  SiteOrigin: string;
  Now: () => number;
  NewId: () => string;
  /** Runs work after the response (`ctx.waitUntil`), so timing does not reveal an account. */
  Defer: (task: Promise<unknown>) => void;
  Log: (event: string, fields: Record<string, string | number>) => void;
  /**
   * Set where Cloudflare Access is the only sign-in (ADR 0194): emailed links and invitations
   * are then off. Null or absent elsewhere.
   */
  Access?: AccessCheck | null;
  /** Null or absent where the candidate Workflow is not bound: reruns answer 503 (ADR 0166). */
  Runs?: CandidateRuns | null;
  /** Null or absent where the pipeline queues are not bound: replay answers 503. */
  Queues?: ReplayQueues | null;
  /** Null or absent where the document bucket or `ERASURE_HASH_KEY` is missing. */
  Erase?: ErasePort | null;
};
