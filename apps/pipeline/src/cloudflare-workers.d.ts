/**
 * The slice of the Workers runtime module `cloudflare:workers` the pipeline uses: the base classes
 * of a Workflow (ADR 0003, ADR 0117) and of a Durable Object (ADR 0017). Hand-written, as the other binding interfaces are, until
 * `@cloudflare/workers-types` is needed (docs/kt/phase-2/dependencies.md). Tests resolve the
 * module to `src/test/cloudflare-workers.ts`.
 */
declare module "cloudflare:workers" {
  export abstract class WorkflowEntrypoint<Env = unknown, Params = unknown> {
    protected ctx: unknown;
    protected env: Env;
    constructor(ctx: unknown, env: Env);
    abstract run(
      event: { payload: Readonly<Params>; timestamp: Date; instanceId: string },
      step: {
        do<T>(
          name: string,
          config: { retries: { limit: number; delay: number } },
          callback: () => Promise<T>,
        ): Promise<T>;
      },
    ): Promise<unknown>;
  }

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
