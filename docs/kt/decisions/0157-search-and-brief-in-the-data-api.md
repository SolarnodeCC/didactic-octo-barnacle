---
title: "0157: Search by meaning and the opportunity brief in the data API"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-API-006, REQ-DASH-009, REQ-PROC-003, REQ-NFR-003, REQ-NFR-005, REQ-NFR-011, REQ-ACC-005, REQ-DATA-010]
---

# 0157: Search by meaning and the opportunity brief in the data API

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Changed by: [ADR 0198](0198-search-ranks-only-publications-with-an-opportunity.md) (search ranks only publications with an opportunity) and [ADR 0182](0182-staging-product-site.md) (staging has the bindings of search)
- Builds on: [ADR 0155](0155-data-api-list-detail-and-score-review.md), [ADR 0156](0156-decision-status-export-and-detail-explanation.md), [ADR 0025](0025-export-policy-mvp.md), [ADR 0056](0056-embedding-index-versioning.md)

## Context

Step 3 of WP4 adds the two remaining reads of the data API: search by meaning (REQ-API-006) and the print-ready brief (REQ-DASH-009). Search makes a model call from the API Worker for the first time, so its cost, budget, and record must fit the pipeline's (REQ-NFR-005, REQ-NFR-011), and the query must never be stored with the user's identity. The `model_call` table only names `processing` and `pipeline` runs, and a search is neither.

## Decision

1. **Search.** `GET /api/v1/opportunities/search?q=` takes a query of 3 to 300 characters and the filters of the list. The query is embedded through the AI Gateway `roi-<env>` with the model of the current index of the registry, and the index bound as `PUBLICATION_VECTORS` returns its 100 most similar publications. Their listed opportunities come back best match first, each with its `Similarity`; the hidden and incomplete ones never. The cursor is the offset in that ranking; each page embeds the query again.
2. **Usage.** Each attempt is a `model_call` row with `run_kind` `processing`, `run_id` `api-search-<day>`, and `step_name` `search`. That run ID names no run row: search is not a run, and the run reports join only their own IDs. Its cost counts toward the day's `budget_day`, which the pipeline opens: the API adds to it and stops it at the limit, and search answers `unavailable` (503) while the day is stopped. `search_query` stays empty, and no log line holds the query.
3. **Limits.** A user may search 60 times an hour (the `AuthLimiter` key `search:<user ID>`); above that the route answers `rate_limited`.
4. **Price table.** The price table moves from `apps/pipeline` to `packages/models` so both Workers bill with the same reviewed table; its mirror test stays in the pipeline.
5. **Bindings.** The API Worker binds `PUBLICATION_VECTORS` and Workers AI in local and preview. Without either, or without a current index under that binding, search answers `unavailable`.
6. **Brief.** `GET /api/v1/opportunities/:id/brief` returns one HTML page built from the stored detail with no model call: the finding as title, the startup name and value proposition, score, band, labels, score model version, review state, the five categories with the fields they were derived from, market figures with an `estimated` label, competitors with an `unverified` label, business case summary, next steps, the source publication with its DOI link, at most eight evidence quotes of at most 500 characters, and the date. Every text is escaped, and the page's policy allows inline style only. An incomplete opportunity gets `conflict`; every role may open it.
7. **Error code.** `unavailable` (503) joins the error codes for a dependency that is off or exhausted.

## Consequences

- The daily usage totals include API search under the step `search`.
- A later migration may add `api` to `model_call.run_kind`; until then the run ID prefix tells search calls apart.
- The dashboard route `/opportunities/:id/brief` can serve this page as it is.
