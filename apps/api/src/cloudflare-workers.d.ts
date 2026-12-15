/**
 * The slice of the Workers runtime module `cloudflare:workers` the API uses: the base class of a
 * Durable Object (ADR 0017). Hand-written, as in `apps/pipeline`. Tests resolve the module to
 * `src/test/cloudflare-workers.ts`.
 */
declare module "cloudflare:workers" {
  /** The part of `DurableObjectState` the limiter uses: its synchronous SQLite storage. */
  export interface DurableObjectStateLike {
    storage: {
      sql: {
        exec<T extends Record<string, unknown>>(
          query: string,
          ...bindings: unknown[]
        ): { toArray(): T[] };
      };
    };
  }

  export abstract class DurableObject<Env = unknown> {
    protected ctx: DurableObjectStateLike;
    protected env: Env;
    constructor(ctx: DurableObjectStateLike, env: Env);
  }
}
