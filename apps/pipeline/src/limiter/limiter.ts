import { type ModelCallLimiter, type ModelCallSlot } from "@roi/models";

import { type AcquireResult } from "./semaphore.js";

/**
 * The calls a Worker makes on the `ModelLimiter` Durable Object (RPC), or on an in-process
 * stand-in in tests.
 */
export interface LimiterHandle {
  acquire(key: string, max: number, leaseMs: number): Promise<AcquireResult>;
  release(key: string, leaseId: string): Promise<void>;
}

/** The `MODEL_LIMITER` binding: one object per limit key (ADR 0017). */
export interface LimiterNamespace {
  getByName(name: string): LimiterHandle;
}

/** The key of the Workers AI limit: one limit per provider (REQ-AGENT-012 AC1). */
export const WORKERS_AI_LIMIT_KEY = "workers-ai";

export type LimiterOptions = {
  Handle: LimiterHandle;
  Key: string;
  /** `model.semaphore_max`. */
  Max: number;
  /** `model.semaphore_lease_ms`: longer than any one provider call. */
  LeaseMs: number;
  Sleep: (ms: number) => Promise<void>;
  Now: () => number;
};

/**
 * A `ModelCallLimiter` over the semaphore. A refused call sleeps and asks again until a slot is
 * free; it is never dropped (AC2). The wait is measured here and recorded with the call (AC4).
 */
export function createLimiter(options: LimiterOptions): ModelCallLimiter {
  return {
    async acquire(): Promise<ModelCallSlot> {
      const started = options.Now();
      for (;;) {
        const result = await options.Handle.acquire(options.Key, options.Max, options.LeaseMs);
        if (result.Ok) {
          return {
            WaitMs: options.Now() - started,
            Concurrency: result.Concurrency,
            release: () => options.Handle.release(options.Key, result.LeaseId),
          };
        }
        await options.Sleep(result.RetryAfterMs);
      }
    },
  };
}
