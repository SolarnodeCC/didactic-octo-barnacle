import { DurableObject, type DurableObjectStateLike } from "cloudflare:workers";

import { type LimiterHandle } from "./limiter.js";
import {
  release,
  sqlSemaphoreStorage,
  tryAcquire,
  type AcquireResult,
  type SemaphoreStorage,
} from "./semaphore.js";

/**
 * The global model-call semaphore (ADR 0017, REQ-AGENT-012): one object per limit key, reached
 * with `MODEL_LIMITER.getByName(key)`. Every Worker instance, queue consumer, and candidate
 * Workflow shares its one exact count. State lives in the object's SQLite storage, whose
 * synchronous calls make each acquire and release atomic; nothing is kept in memory.
 */
export class ModelLimiter extends DurableObject<unknown> implements LimiterHandle {
  private readonly semaphore: SemaphoreStorage;

  constructor(ctx: DurableObjectStateLike, env: unknown) {
    super(ctx, env);
    this.semaphore = sqlSemaphoreStorage(ctx.storage.sql);
  }

  acquire(key: string, max: number, leaseMs: number): Promise<AcquireResult> {
    return Promise.resolve(
      tryAcquire(this.semaphore, {
        Key: key,
        Max: max,
        LeaseMs: leaseMs,
        Now: Date.now(),
        NewId: () => crypto.randomUUID(),
      }),
    );
  }

  release(key: string, leaseId: string): Promise<void> {
    release(this.semaphore, { Key: key, LeaseId: leaseId, Now: Date.now() });
    return Promise.resolve();
  }
}
