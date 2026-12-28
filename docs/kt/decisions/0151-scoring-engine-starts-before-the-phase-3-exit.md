---
title: "0151: The scoring engine starts before the phase 3 exit, with score model version 1"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-SCORE-001, REQ-SCORE-002, REQ-SCORE-003, REQ-SCORE-004, REQ-SCORE-005, REQ-SCORE-008, REQ-NFR-020]
---

# 0151: The scoring engine starts before the phase 3 exit, with score model version 1

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Builds on: [ADR 0005](0005-derive-category-scores.md), [ADR 0040](0040-evidence-levels-and-readiness-label.md), [ADR 0117](0117-thin-slice-runs-in-process.md)

## Context

The [phase 4 dependencies](../phase-4/dependencies.md) propose that WP1 (scoring engine) may start before the phase 3 exit, because it needs only the shape of the agent outputs, which the contracts in `packages/models` fix, and they ask the owner to record that in an ADR. On 2026-12-14 the owner asked to continue building functionality while the phase 3 exit items (label review, benchmark rounds, the golden-set run) are open.

[Scoring](../scoring.md) and ADR 0005 fix the weights and the derivation rules. They leave four things open that code has to decide: how a category value is held so that the weighted sum is exact, which currencies a SAM may use, which market figures make a score `estimate-based`, and the exact rule for the market and reason-to-win evidence levels, which [evidence levels](../evidence-and-readiness.md) describes by its typical outcome.

## Options considered

1. **Wait for the phase 3 exit.** The scoring engine and everything after it (data API, dashboard) wait for the label review and the benchmark rounds, although nothing in WP1 depends on their results.
2. **Start WP1 now as a separate package, wire it into the pipeline in a second step, and fix the open points below.** Chosen.

## Decision

- **Start.** WP1 starts before the phase 3 exit. WP2 (calibration) and the phase 4 exit still wait for it, because they need scored outputs of real agents.
- **Package.** `packages/scoring` holds the engine as plain code: `scoreOpportunity(input, model)` derives the five categories, weighs them, bands the result, explains it, and derives the evidence levels and the readiness label.
- **Wiring.** The scoring step of the candidate Workflow replaces the placeholder score model of the thin slice (ADR 0117) with the engine and the active score model.
  - Migration 0024 adds score model `v1` as the active model, and `score.readiness_json`.
  - The step reads the run's candidate, agent outputs, and evidence, and stores the categories, the explanation, the `estimate-based` flag, and the readiness with the score (REQ-SCORE-008 AC5).
  - An incomplete opportunity's `scoring` step records every missing category in its note.
  - The step refuses an active model whose rule version the engine does not implement.
  - `placeholder-0` stays in `score_model`, inactive, so its stored scores keep their version.
- **Score model version 1.**
  - Weights of scoring.md: 20, 25, 20, 15, and 20 percent.
  - Derivation rules of ADR 0005, rule version `adr-0005-v1`.
  - Currency table: EUR 1 and USD 0.91 (EUR per USD, about 1.1 USD per EUR, as the Market Analysis prompt converts). A SAM in another currency cannot be scored, so Market Potential is missing and the opportunity is incomplete (REQ-SCORE-005).
- **Exact arithmetic.** A category value is held in whole hundredths of a point and rounded half up to them. Novelty, Technical Feasibility, and Strategic Relevance are whole points already. Hundredths times whole-percent weights give ten-thousandths of a point in integers, so the final score is an integer floor and 69.5 becomes 70 (REQ-SCORE-001 AC2, REQ-SCORE-002 AC2).
- **Estimate-based.** A score is `estimate-based` while the SAM or the growth rate, the figures it reads, has `Basis: estimated` (REQ-SCORE-004 AC3). The TAM is not read. The placeholder model, which also looked at the TAM, is unchanged.
- **Incomplete.** Each category is derived on its own, and an incomplete opportunity names every missing category with its reason (REQ-SCORE-005 AC1). A stored output that no longer matches its contract counts as missing.
- **Explanation.** Each category keeps the agent fields it read, their values, and the evidence items of those fields and their sub-fields (`Competitors` covers `Competitors.0`) (REQ-SCORE-004 AC1).
- **Evidence levels from the pipeline** (REQ-SCORE-008 AC1, AC2). The pipeline never sets E3.

| Element | E0 | E2 | E1 |
| --- | --- | --- | --- |
| Problem | no candidate | the candidate's `EvidenceQuote`, verbatim in the publication (REQ-PROC-006) | never from the pipeline |
| Customer | no candidate | the candidate's `CustomerQuote` | never from the pipeline |
| Market | no valid Market Analysis output | the SAM and the growth rate are both `sourced`, each with `external-url` evidence | otherwise |
| Reason to win | no valid Competition output | at least one competitor is `Verified` with `external-url` evidence for `Competitors.<i>` | otherwise |
| Why now | no candidate, or `WhyNow` empty | `WhyNow` with its verified `WhyNowQuote` | never from the pipeline |

So the market is E2 exactly when the score is not `estimate-based` and the sources are stored.

## Consequences

- REQ-SCORE-001 to REQ-SCORE-005 and REQ-SCORE-008 are `in-progress`. The engine is unit-tested, and the candidate pipeline and the thin slice score with `v1`. The data API and the dashboard show the explanation and the readiness in WP4 and WP6.
- The thin-slice example scores 71 (High, `estimate-based`) under v1 as under `placeholder-0`, with Market Potential 76.11 instead of 76.1 and a weighted sum of 71.0275 instead of 71.22. Its readiness is `assumed`: problem and customer E2, market and reason to win E1, why now E0.
- The currency table and the constants are tuned with the calibration set (REQ-SCORE-006); each change is a new score model version (REQ-SCORE-003 AC3).
- Category values use `Math.log10` and `Math.sqrt`, which are not integer arithmetic. They are rounded to hundredths before the exact weighted sum, so only a value on a rounding boundary can differ between runtimes; Workers and Node use the same engine.
