import { describe, expect, it } from "vitest";

import { createLimiter, type LimiterHandle } from "./limiter.js";
import { ModelLimiter } from "./limiter-object.js";
import { MAX_POLL_MS, MemorySemaphoreStorage, release, tryAcquire } from "./semaphore.js";
import { fakeDurableObjectState } from "../test/fake-durable-object.js";

function counter() {
  let n = 0;
  return () => `lease_${(n += 1)}`;
}

describe("REQ-AGENT-012: the model-call semaphore", () => {
  it("REQ-AGENT-012: AC1 grants at most the maximum slots per key and counts the holders", () => {
    const storage = new MemorySemaphoreStorage();
    const options = { Key: "workers-ai", Max: 2, LeaseMs: 60_000, Now: 1_000, NewId: counter() };
    expect(tryAcquire(storage, options)).toEqual({
      Ok: true,
      LeaseId: "lease_1",
      Concurrency: 1,
    });
    expect(tryAcquire(storage, options)).toMatchObject({ Ok: true, Concurrency: 2 });
    expect(tryAcquire(storage, options)).toEqual({ Ok: false, RetryAfterMs: MAX_POLL_MS });
    // Another key has its own count.
    expect(tryAcquire(storage, { ...options, Key: "other" })).toMatchObject({ Ok: true });

    release(storage, { Key: "workers-ai", LeaseId: "lease_1", Now: 1_000 });
    expect(tryAcquire(storage, options)).toMatchObject({ Ok: true, Concurrency: 2 });
  });

  it("REQ-AGENT-012: AC1 a lease that is never released expires, so a crashed holder blocks no one", () => {
    const storage = new MemorySemaphoreStorage();
    const options = { Key: "workers-ai", Max: 1, LeaseMs: 300, Now: 0, NewId: counter() };
    tryAcquire(storage, options);
    // The refusal asks again around the expiry, never later than the poll interval.
    expect(tryAcquire(storage, { ...options, Now: 200 })).toEqual({
      Ok: false,
      RetryAfterMs: 100,
    });
    expect(tryAcquire(storage, { ...options, Now: 300 })).toMatchObject({
      Ok: true,
      Concurrency: 1,
    });
    // Releasing the expired lease later changes nothing.
    release(storage, { Key: "workers-ai", LeaseId: "lease_1", Now: 400 });
    expect(tryAcquire(storage, { ...options, Now: 400 })).toMatchObject({ Ok: false });
  });

  it("REQ-AGENT-012: rejects a maximum that is not a positive whole number", () => {
    const storage = new MemorySemaphoreStorage();
    expect(() =>
      tryAcquire(storage, { Key: "k", Max: 0, LeaseMs: 1, Now: 0, NewId: counter() }),
    ).toThrow(/positive whole number/);
  });

  it("REQ-AGENT-012: the Durable Object runs the semaphore over its own SQLite storage", async () => {
    const state = fakeDurableObjectState();
    const object = new ModelLimiter(state, {});
    const first = await object.acquire("workers-ai", 1, 60_000);
    expect(first).toMatchObject({ Ok: true, Concurrency: 1 });
    expect(await object.acquire("workers-ai", 1, 60_000)).toMatchObject({ Ok: false });
    if (first.Ok) {
      await object.release("workers-ai", first.LeaseId);
    }
    expect(await object.acquire("workers-ai", 1, 60_000)).toMatchObject({ Ok: true });
    // A new instance of the object, as after eviction, reads the same leases from storage.
    expect(await new ModelLimiter(state, {}).acquire("workers-ai", 1, 60_000)).toMatchObject({
      Ok: false,
    });
  });
});

describe("REQ-AGENT-012: the limiter client", () => {
  it("REQ-AGENT-012: AC2 a refused call sleeps and asks again until a slot is free, and reports its wait", async () => {
    let clock = 0;
    const answers = [
      { Ok: false as const, RetryAfterMs: 250 },
      { Ok: false as const, RetryAfterMs: 120 },
      { Ok: true as const, LeaseId: "lease_9", Concurrency: 8 },
    ];
    const released: string[] = [];
    const handle: LimiterHandle = {
      acquire: () => Promise.resolve(answers.shift()!),
      release: (_key, leaseId) => {
        released.push(leaseId);
        return Promise.resolve();
      },
    };
    const sleeps: number[] = [];
    const limiter = createLimiter({
      Handle: handle,
      Key: "workers-ai",
      Max: 8,
      LeaseMs: 300_000,
      Sleep: (ms) => {
        sleeps.push(ms);
        clock += ms;
        return Promise.resolve();
      },
      Now: () => clock,
    });

    const slot = await limiter.acquire();
    expect(sleeps).toEqual([250, 120]);
    expect(slot).toMatchObject({ WaitMs: 370, Concurrency: 8 });
    await slot.release();
    expect(released).toEqual(["lease_9"]);
  });
});
