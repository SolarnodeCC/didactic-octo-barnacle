---
title: "0166: An admin rerun is a new pipeline run that reuses the completed steps"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-ADM-002, REQ-AGENT-016, REQ-NFR-005, REQ-ACC-009, REQ-API-005]
---

# 0166: An admin rerun is a new pipeline run that reuses the completed steps

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-15
- Builds on: [ADR 0063](0063-automatic-recovery-without-an-admin.md), [ADR 0165](0165-admin-hide-and-unhide.md)

## Context

REQ-ADM-002 asks for an admin rerun of a failed or incomplete candidate that creates a new pipeline run, starts at the first failed step, reuses the stored outputs of completed steps, keeps the previous run, outputs, and scores, respects the daily budget, and is audited. A complete candidate needs an explicit option to rerun from the first step. The automatic re-drive (ADR 0063) restarts the same run under a new Workflow instance. The candidate Workflow runs in the pipeline Worker; the admin API runs in the data API Worker.

## Decision

1. **A new run with a link.** Migration 0032 adds `pipeline_run.rerun_of` (the run it follows) and `reuse_completed` (0 or 1). A rerun inserts a new run with status `running`; nothing of the earlier run changes.
2. **Which steps are reused.** With `reuse_completed = 1`, each step that the earlier run completed, or reused itself, counts as complete in the new run, and its output and evidence are read from the run that produced them (`stepSources` in `packages/models`). The Workflow therefore starts at the first step that no run in the chain completed. With `FromStart`, nothing is reused.
3. **When it is allowed.** `POST /admin/candidates/:id/rerun` answers 404 for an unknown candidate, 409 for a retracted or hidden one, one that has not started, one whose latest run is still running, and a complete one without `FromStart`. It answers 503 when the day's model budget is spent (`budget_day`), with the message "The daily model budget is reached. Try again tomorrow.", and starts nothing. The per-call budget check of the pipeline still applies during the run.
4. **Starting the Workflow.** The data API Worker binds the pipeline Worker's candidate Workflow across scripts (`[[workflows]]` with `script_name`) in local and preview, and creates an instance named after the new run. If the start fails, the run is marked `incomplete` and the route answers 503.
5. **Record.** One batch writes the run, an `admin_action` row `rerun` with the optional reason, and the audit event `candidate.rerun` with opaque IDs only.
6. **Reading.** The opportunity detail and the automatic re-drive follow the latest run of the candidate; the detail shows the outputs that run stands for, including reused ones. The score of the earlier run stays current until the new run scores the candidate.
7. **Dashboard.** An admin gets "Run again" on an incomplete opportunity and "Run again from the start" on a complete one, in the Administration section of the detail page; a hidden opportunity offers neither.

## Consequences

- A rerun after a prompt fix costs only the steps that did not complete.
- Every rerun stays in the history with its link, so a later audit sees which run produced each output.
- Staging has the same cross-script binding since [ADR 0196](0196-daily-candidate-runs-in-staging.md). Production needs it when the data API reaches it.
