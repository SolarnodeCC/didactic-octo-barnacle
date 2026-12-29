---
title: "0198: Search ranks only publications with an opportunity"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-API-006, REQ-DASH-015, REQ-PROC-002, REQ-PROC-003, REQ-NFR-020]
---

# 0198: Search ranks only publications with an opportunity

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-27
- Changes: [ADR 0157](0157-search-and-brief-in-the-data-api.md) (which publications search ranks)
- Builds on: [ADR 0056](0056-embedding-index-versioning.md)

## Context

Search by meaning took the 100 publications closest to the query, the most Vectorize returns, and then kept those with a listed opportunity. On 2026-12-27 staging held 97,863 vectors, and 20 of those publications had an opportunity. A matching opportunity was dropped as soon as 100 other publications were closer, so a search found almost nothing. The tests used a corpus of a few publications and did not show it.

## Options considered

1. **A metadata filter in the existing index.** Vectorize applies the filter before it takes the closest vectors. It needs one new metadata index, and only applies to vectors written after that index exists.
2. **A second index with opportunity vectors only.** The same result, with a second copy to delete on a retraction and to rebuild on a model change.
3. **Read the vectors of all opportunities and compare them in the API Worker.** No new resource, but Vectorize returns at most 20 vectors a call, so a search gets slower with every day of candidate runs.

## Decision

Option 1.

- The metadata field `has_opportunity` (number) is 1 on the vector of a publication with an opportunity, and absent on every other vector. Bootstrap creates its metadata index.
- The recovery cron marks at most 100 vectors per index every 30 minutes. It reads the stored vector, writes it back with the field, and sets `embedding.opportunity_marked_at` (migration 0040). There is no model call. This covers new opportunities, existing ones, and a new embedding index.
- The search of the data API filters on the field. The search of the pipeline still ranks all publications.
- A hidden or incomplete opportunity is marked too, and is left out when the results are read from D1, as before.

## Consequences

- **Order of the rollout.** `Staging bootstrap` with `apply` has to run before the next `Staging deploy`; the automated pipeline stops until the metadata index exists. `Product deploy` comes last. Until the first recovery cron after the staging deploy, search returns nothing in a new API version.
- A new opportunity can be found by search up to 30 minutes after it is stored.
- Search still ranks at most 100 publications, now all with an opportunity. Filters of the list apply after that, so a narrow filter can still miss a match once there are far more than 100 opportunities.
