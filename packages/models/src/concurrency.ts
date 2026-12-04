/**
 * The global limit on model calls in flight (REQ-AGENT-012, ADR 0017). `callModel` and
 * `callEmbedding` take a slot before each provider call and give it back after, whatever the
 * outcome. Waiting for a slot is not an attempt (AC2), and the wait is not part of the latency.
 */
export interface ModelCallLimiter {
  /** Resolves once a slot is free; never drops the call. */
  acquire(): Promise<ModelCallSlot>;
}

export type ModelCallSlot = {
  /** How long the call waited for its slot, in milliseconds. */
  WaitMs: number;
  /** Calls in flight once this one took its slot, itself included. */
  Concurrency: number;
  /** Gives the slot back; a lost release is covered by the lease timeout. */
  release(): Promise<void>;
};

/** What a usage record keeps of a slot: nothing when no limiter is configured. */
export type SlotUsage = { WaitMs: number; Concurrency: number | null };

/**
 * Runs one provider call inside a slot. The slot is released before the outcome is returned,
 * so writing the usage record never holds it.
 */
export async function withSlot<T>(
  limiter: ModelCallLimiter | undefined,
  call: () => Promise<T>,
): Promise<
  { Slot: SlotUsage; LatencyMs: number } & ({ Ok: true; Value: T } | { Ok: false; Error: unknown })
> {
  const slot = limiter ? await limiter.acquire() : null;
  const usage: SlotUsage = slot
    ? { WaitMs: Math.max(0, Math.round(slot.WaitMs)), Concurrency: slot.Concurrency }
    : { WaitMs: 0, Concurrency: null };
  // Latency starts once the slot is held, so it never includes the wait.
  const started = Date.now();
  let outcome: { Ok: true; Value: T } | { Ok: false; Error: unknown };
  try {
    outcome = { Ok: true, Value: await call() };
  } catch (error) {
    outcome = { Ok: false, Error: error };
  }
  const latency = Date.now() - started;
  await slot?.release().catch(() => undefined);
  return { Slot: usage, LatencyMs: latency, ...outcome };
}
