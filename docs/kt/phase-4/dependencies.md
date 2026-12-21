---
title: Phase 4 dependencies
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-14
related: [REQ-SCORE-006, REQ-ACC-007, REQ-NFR-022]
---

# Phase 4 dependencies

## Gates

Phase 4 starts when every gate below is closed ([Definition of Ready](../roadmap.md#definition-of-ready-for-a-phase)). WP0 may run before then, because the gates need it.

Proposal for the owner: WP1, WP3, and WP5 depend on no phase 3 result except the shape of the agent outputs, which the contracts in `packages/models` fix. They may start before the phase 3 exit once the owner records that in an ADR, as phase 3 started WP2 to WP5 before the phase 2 exit. WP1 started on 2026-12-14 at the owner's request ([ADR 0151](../decisions/0151-scoring-engine-starts-before-the-phase-3-exit.md)). WP2 and the exit always wait for the phase 3 exit, because they need scored outputs of real agents; the calibration method of WP2 is fixed and tested before then, so that it is chosen before any score is in view ([ADR 0152](../decisions/0152-score-calibration-method.md)). WP3 step 1, the accounts core in local and preview, started on 2026-12-14 before OQ-035; its exit in staging still waits for the hostnames and a working Resend sender ([ADR 0153](../decisions/0153-accounts-core-before-the-hostnames.md)).

| Gate | State on 2026-12-14 | Owner | Target | Evidence that closes it |
| --- | --- | --- | --- | --- |
| Phase 3 exit | Open: the agents are built; the label review, the WP4 and WP5 benchmark rounds, WP6, and the WP9 golden-set run are open ([exit evidence](../phase-3/exit-evidence.md)) | Lead engineer | to set in WP0 | The phase 3 exit evidence complete |
| OQ-035: product hostnames | Staging answered: `staging.wispel.cc` ([ADR 0182](../decisions/0182-staging-product-site.md)). Preview and production stay open | `@SolarnodeCC` | before WP3 in staging | The hostnames in [staging product](../staging-product.md) |
| Resend sending works | Staging account mail uses `sign-in@qesto.cc` (ADR 0182). Alert mail already uses `alerts@qesto.cc` (ADR 0149). `wispel.cc` stays open for production | `@SolarnodeCC` | before WP3 | A delivered sign-in e-mail from staging |
| Requirement and design documents approved | Draft | Product owner | to set in WP0 | WP0: the phase 4 documents `approved` |
| Daily budget calibrated | Open: the formula of ADR 0023 needs the measured cost per complete opportunity of phase 3 (OQ-021) | Lead engineer | the phase 3 WP9 run | The calibrated budget recorded before scoring goes live |

The targets are proposals for the owner to confirm.

## Order of the work packages

```mermaid
flowchart TD
  WP0[WP0 Readiness] --> WP1[WP1 Scoring engine]
  WP0 --> WP3[WP3 Accounts and sign-in]
  WP1 --> WP2[WP2 Score calibration]
  P3{Phase 3 exit} --> WP2
  WP1 --> WP4[WP4 Data API]
  WP3 --> WP4
  WP3 --> WP5[WP5 Dashboard foundation]
  WP4 --> WP6[WP6 Opportunity views]
  WP5 --> WP6
  WP4 --> WP7[WP7 Admin operations]
  WP5 --> WP7
  WP6 --> WP8[WP8 Privacy and service levels]
  WP7 --> WP8
  WP2 --> WP9[WP9 Exit]
  WP8 --> WP9
```
