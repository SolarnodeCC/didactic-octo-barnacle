---
title: "0168: The usage and cost view sums model_call per day, step, and agent for admins"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-DASH-008, REQ-NFR-005, REQ-NFR-011, REQ-AGENT-011, REQ-NFR-012]
---

# 0168: The usage and cost view sums model_call per day, step, and agent for admins

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-15
- Builds on: [ADR 0018](0018-separate-auth-and-admin-api.md), [ADR 0167](0167-role-matrix-gates-dispatch.md)

## Context

REQ-DASH-008 asks admins for total tokens, calls, and cost over a date range; consumption and spend per day against the daily budget; a breakdown by pipeline step and agent with each agent's invalid-output share and repair rate; the mean and median cost per opportunity; estimates labeled; and no per-user figures. Every model and search call is a `model_call` row with tokens, cost in `BUDGET_CURRENCY`, `estimated`, and `outcome`; `budget_day` holds each day's limit; an agent output's envelope lists its `Repairs`.

## Decision

1. **Route.** `GET /admin/usage?from&to` (admin only, in the role matrix) takes days as `YYYY-MM-DD`, at most 92 days; without dates it shows the 30 days up to today (UTC). Its response is `UsageResponseSchema` in `packages/models`.
2. **Sums.** Totals, the per-day rows (every day of the range, zero when nothing ran, with that day's `budget_day.limit_amount` or null), the per-step rows, and the per-agent rows sum `model_call` over the range by `created_at`. `EstimatedCost` is the part of the cost whose row is `estimated`; the dashboard labels it.
3. **Agent quality.** The invalid-output share is the agent's calls with outcome `invalid-output` over its calls. The repair rate is the share of the agent's stored outputs in the range whose envelope lists at least one repair. Both are null without calls or outputs.
4. **Cost per opportunity.** The pipeline calls (`run_kind = 'pipeline'`) in the range are summed per candidate that has an opportunity; the mean and median are over those candidates. Triage and extraction calls belong to publications and are left out.
5. **Reads stay on indexes.** `model_call` is read through its `created_at` index; migration 0033 adds `agent_output (created_at)` for the repair share. A test checks the query plans.
6. **Dashboard.** `/admin/usage` is a server-rendered page with a date form, the totals, and tables per day, step, and agent; the shell shows the Usage link to admins only, and the page answers 404 to other roles.

## Consequences

- The view needs no new record: it reads what the pipeline already writes.
- The figures name no user. Search by meaning is the one model call a user starts, and its `model_call` rows hold no user or query ([ADR 0157](0157-search-and-brief-in-the-data-api.md)).
