---
title: "0135: The global model-call limit in a Durable Object"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-04
related: [REQ-AGENT-012, REQ-AGENT-009, REQ-NFR-005, REQ-NFR-020]
---

# 0135: The global model-call limit in a Durable Object

- Decision status: Accepted
- Date: 2026-12-04
- Builds on: [ADR 0017](0017-durable-objects-for-global-limits.md), [ADR 0134](0134-real-candidate-steps.md)
- Changes: `packages/models` (`ModelCallLimiter`), `apps/pipeline/src/limiter/`, `wrangler.toml`, migration 0018, and the processing run report. This is the second of three WP2 pull requests.

## Context

In phase 2 the model queue's concurrency of 8 was the only bound on calls in flight (ADR 0053). Since ADR 0134, candidate Workflows call Workers AI too, three steps at a time, outside that queue. REQ-AGENT-012 asks for one limit across every run and instance, held by the Durable Object semaphore of ADR 0017.

## Decision

- **Where the slot is taken.** `callModel` and `callEmbedding` take a slot from an optional `Limiter` before each provider call and release it right after, whatever the outcome. The slot is held only for the call itself: not while writing the usage record and not during the backoff between attempts. Waiting is not an attempt (AC2), and latency is measured from the moment the slot is held. A failed release is ignored, because the lease expires.
- **The object.** `ModelLimiter` is a SQLite-backed Durable Object. There is one object per limit key, and the Workers AI key is `workers-ai`, so the limit is per provider (AC1). The leases of a key are one JSON row. The object reads and writes it with the synchronous `sql.exec`, so each acquire and release is atomic without `blockConcurrencyWhile`. An integration test showed that an `await` between the read and the write let every caller through at once.
- **Leases.** A lease lasts `model.semaphore_lease_ms`, 5 minutes, which is longer than any one model call, so only a crashed holder's slot expires. A refused caller sleeps until the next lease expiry or 250 ms, whichever is sooner, and asks again. It never gives up (AC2).
- **Configuration.** `model.semaphore_max` stays 8, as in `defaults.md`. The class migration is top level in `wrangler.toml`, so every environment inherits it. Each environment binds `MODEL_LIMITER`, because Wrangler does not inherit Durable Object bindings. Without the binding, as in tests and the slice command, calls are not limited.
- **Report (AC4).** Migration 0018 adds `model_call.wait_ms` and `model_call.concurrency`. The processing run report gains a `Concurrency` section: the peak concurrency, the total wait, and how many calls waited. Because the limit is platform-wide, the section covers the day's model calls of every run kind, not only the run's own calls.

## Consequences

- The model queue's consumer concurrency stays 8. With the semaphore at 8 as well, triage and extraction now share their slots with the candidate Workflows instead of having all 8 to themselves.
- Searches are not model calls and do not take a slot. They are bounded by `search.max_calls_per_agent_run`.
- AC3 (429 with `Retry-After`) was already met by `callModel`. Each retry takes a new slot.
