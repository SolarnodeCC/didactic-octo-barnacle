---
title: "0169: The pipeline health view reads the last runs, counts, and budget stops for admins"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-DASH-012, REQ-NFR-005, REQ-NFR-008, REQ-NFR-012, REQ-ADM-002]
---

# 0169: The pipeline health view reads the last runs, counts, and budget stops for admins

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-15
- Builds on: [ADR 0167](0167-role-matrix-gates-dispatch.md), [ADR 0168](0168-usage-and-cost-view.md)

## Context

REQ-DASH-012 asks admins for the last run per source with its counts and failures, the number of incomplete opportunities, when a budget stop happened with a link to usage and cost, and a refusal for other roles. The pipeline already writes `ingestion_run` per source, a daily `processing_run`, `budget_day` with `stopped_at`, `redrive` with `final` for items it gave up on, and `opportunity.pipeline_status`.

## Decision

1. **Route.** `GET /admin/pipeline` (admin only, in the role matrix and the route catalog) returns `PipelineHealthSchema` from `packages/models`.
2. **Sources.** For every source name, the latest `ingestion_run` by start time with its status, times, counts, the number of failures, and the first 10 failure reasons; null when the source never ran.
3. **Processing.** The latest `daily` processing run with its counts and failures, shown the same way.
4. **Opportunities.** The number of opportunities with status `incomplete`, of pipeline runs still running, and of candidates whose re-drive gave up (`redrive.final = 1`), which an admin can rerun (ADR 0166).
5. **Budget stops.** The days of the last 30 with `stopped_at` set, newest first, with the limit and the amount spent. The page links to usage and cost for the money.
6. **Reads.** Each read is an index lookup or a count on an indexed column; a test checks the query plans of the run and budget reads.
7. **Dashboard.** `/admin/pipeline` is a server-rendered page. Failure reasons come from sources and models, so they are rendered as text. The shell shows the Pipeline link to admins only, and the page answers 404 to other roles.

## Consequences

- The view needs no new record or migration.
- An admin sees at a glance whether to rerun failed candidates or wait for the automatic re-drive.
