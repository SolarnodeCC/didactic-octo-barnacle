/**
 * Stands in for the Workers runtime module `cloudflare:workers` under vitest, which runs in
 * Node (vitest.config.ts alias). Only the Workflow and Durable Object base classes are needed.
 */
export class WorkflowEntrypoint<Env = unknown> {
  protected ctx: unknown;
  protected env: Env;

  constructor(ctx: unknown, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}

/** The part of `DurableObjectState` the limiter uses; tests back it with SQLite in memory. */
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

export class DurableObject<Env = unknown> {
  protected ctx: DurableObjectStateLike;
  protected env: Env;

  constructor(ctx: DurableObjectStateLike, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}
