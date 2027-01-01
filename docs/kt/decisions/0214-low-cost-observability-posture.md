---
title: "0214: Low-cost observability posture"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2027-01-01
related: [REQ-NFR-008, REQ-NFR-003, REQ-NFR-005, REQ-NFR-011, REQ-NFR-019]
---

# 0214: Low-cost observability posture

- Decision status: Accepted
- Date: 2027-01-01
- Changes: [monitoring](../operations.md#monitoring). No Wrangler sampling or OpenTelemetry destination changes in this decision. Amends the cost path of [ADR 0077](0077-full-workers-observability.md); does not replace its staging and production log and trace settings.

## Context

The platform already follows runs and failures with Cloudflare Workers Observability ([ADR 0077](0077-full-workers-observability.md), [ADR 0121](0121-redact-query-strings-in-traces.md)), structured log lines, run reports, GitHub and email alerts (REQ-NFR-008, REQ-NFR-019), first-party model cost in D1 and AI Gateway (REQ-NFR-003, REQ-NFR-011, REQ-NFR-005), and the admin usage and pipeline health views. Model spend dominates cost. Cloudflare Observability bills shared ingestion and storage from 1 December 2026 on Workers Paid (50 GB ingestion and 10 GB-month storage included per billing cycle; overage priced per GB). Workers tracing is OpenTelemetry-compatible and can export to an OTLP destination by configuration. Custom and infrastructure metrics cannot go through that export.

## Options considered

1. **Keep Cloudflare-native observability as primary; treat OTLP export and Analytics Engine as optional later steps.** Chosen: near-zero extra cost, meets REQ-NFR-008 with what is already built, and leaves a clear path when Observability metering starts or when seven-day retention is not enough.
2. **Add a third-party APM (Honeycomb, Sentry, Grafana) as the primary debugger now.** Rejected: doubles tooling and cost while model calls remain the expensive surface.
3. **Instrument Workers with an OpenTelemetry SDK, Tail Workers, or Logpush as the default shipper.** Rejected: Cloudflare automatic traces and dashboard OTLP destinations cover export without per-invocation Tail cost or a Logpush pipeline; an SDK is unnecessary until automatic spans miss a boundary that run reports cannot cover.

## Decision

1. **Primary system.** Cloudflare Workers Logs, Traces, and Issues remain the debugger for Workers. D1 `model_call` and `budget_day`, AI Gateway, and the admin usage and pipeline pages remain the cost and health product surface. GitHub issues and Resend remain paging. Do not add an OpenTelemetry SDK, Tail Workers, Logpush, or Sentry for the MVP.
2. **Sampling (when volume warrants, before production volume or 1 December 2026 metering).** Keep pipeline logs at high sampling so failures stay followable. Lower pipeline **trace** sampling on high-volume queue consumers if ingestion grows (for example `0.1`–`0.25`), and keep errors findable through Issues and run reports. Leave API, dashboard, and review Workers on their lighter settings unless debugging needs persisted logs and traces; if those are enabled under load, sample traces (for example `0.05`–`0.1`). Prefer `persist = true` in Cloudflare only; do not also export until retention or query needs appear. Concrete Wrangler rates ship in a later change that updates the config tests.
3. **Optional OpenTelemetry export.** Trigger: need for retention beyond seven days, a shared query UI outside the Cloudflare dashboard, or correlation elsewhere. Prefer a free-tier OTLP sink via Observability destinations, wire the pipeline Worker first, and set `persist = false` when the destination is primary storage so Cloudflare storage stays low after metering starts. Do not add custom spans in application code unless automatic spans miss a critical boundary.
4. **Optional Analytics Engine.** Use only for rollups OpenTelemetry cannot export and D1 is awkward for (for example per-route latency or error counts). Do not duplicate `model_call` cost into Analytics Engine; D1 remains the money source of truth. Treat published Paid rates (included write points per month, then per-million overage) as the cost ceiling even while usage is unbilled.

## Consequences

- Observability cost stays near zero relative to model spend; OpenTelemetry remains available as configuration when needed.
- ADR 0077's full pipeline log and trace settings stay until a sampling change lands with measured volume.
- A later ADR or Wrangler change records destination names and sampling rates when Tier 1 or Tier 2 is switched on.
