---
title: "0202: Staging only until production is needed"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-29
related: [REQ-NFR-020]
---

# 0202: Staging only until production is needed

- Decision status: Accepted
- Date: 2026-12-29
- Changes: the weekly schedule of [ADR 0044](0044-weekly-production-release.md), AC6 of REQ-NFR-020, and the environments in [operations](../operations.md)

## Context

Staging costs about EUR 103 a month, estimated from the usage of December 2026 and including the evals in CI. A production environment with the same volume would run the pipeline a second time, about EUR 68 a month more. The platform has one user, who works on staging.

Production has never been deployed: on 2026-12-29 the account holds no production Worker or bucket, and the two `Production deploy` runs of 2026-12-21 failed. The weekly release still ran its plan every Tuesday, and only the variable `PRODUCTION_AUTO_RELEASE` kept it from deploying.

## Options considered

1. **Staging and production side by side.** Pays for the pipeline twice for one user.
2. **Production, with processing in staging off.** Production would start empty, and the evidence for the phase 2 and 3 exits is collected on staging.
3. **Staging only.** Chosen by the owner on 2026-12-29.

## Decision

- Staging is the only running environment.
- `Production release` has no schedule. A run by hand still prints the plan.
- `Production deploy` is skipped, also when it is started by hand, unless the repository variable `PRODUCTION_ENABLED` is `true`. The variable is not set, so production is off by default.
- The production sections of `wrangler.toml` and the deploy workflows stay. They cost nothing and keep the way back short.

To turn production on: complete the launch checklist in [operations](../operations.md), set `PRODUCTION_ENABLED` and `PRODUCTION_AUTO_RELEASE` to `true`, and restore the weekly schedule. Decide then whether staging keeps its daily processing (`PROCESSING_ENABLED`, `CANDIDATE_DAILY_RUNS`) and whether its data moves to production.

## Consequences

- No second pipeline is paid for.
- Every merge to `main` reaches the environment the owner uses, with only CI before it. There is no soak time.
- Sign-in on staging is through Cloudflare Access, for one user ([ADR 0194](0194-staging-signs-in-with-cloudflare-access.md)). A second person needs a change to that decision.
- The launch checklist, and with it the phase 4 exit, stays open.
