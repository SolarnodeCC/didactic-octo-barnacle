import { DurableObject, type DurableObjectStateLike } from "cloudflare:workers";

import { countHit, isOver, sqlCounterStorage, type CounterStorage } from "./limits.js";

/**
 * The sign-in rate limiter (ADR 0017, REQ-ACC-005): one object per limit key, reached with
 * `AUTH_LIMITER.getByName(key)`. Its SQLite storage is synchronous, so each count is atomic.
 */
export class AuthLimiter extends DurableObject<unknown> {
  private readonly counters: CounterStorage;

  constructor(ctx: DurableObjectStateLike, env: unknown) {
    super(ctx, env);
    this.counters = sqlCounterStorage(ctx.storage.sql);
  }

  hit(key: string, limit: number): Promise<boolean> {
    return Promise.resolve(countHit(this.counters, key, limit, Date.now()));
  }

  over(key: string, limit: number): Promise<boolean> {
    return Promise.resolve(isOver(this.counters, key, limit, Date.now()));
  }
}
