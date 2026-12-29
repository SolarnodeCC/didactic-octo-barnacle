---
title: "0162: The priority matrix is a data API route and a server-rendered chart"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-DASH-010, REQ-DASH-002, REQ-DASH-006, REQ-SCORE-005, REQ-SCORE-006, REQ-NFR-013]
---

# 0162: The priority matrix is a data API route and a server-rendered chart

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Builds on: [ADR 0155](0155-data-api-list-detail-and-score-review.md), [ADR 0160](0160-dashboard-opportunity-list-and-detail.md)

## Context

REQ-DASH-010 asks for a chart of Market Potential against Technical Feasibility with four named quadrants, the list filters, and a table as the accessible alternative. The route catalog names `GET /api/v1/matrix`. Both values are category values of the current score, so no model call is needed.

## Decision

1. **Configuration.** `packages/models` holds the thresholds and quadrant names (`MATRIX_CONFIG`: 60 and 60; Pursue now, Needs technology, Quick win, Monitor) and `quadrantOf`, where a value equal to a threshold counts as high. They change in code and are tuned on the calibration set (REQ-SCORE-006).
2. **Route.** `GET /api/v1/matrix` takes the filters of the list without a page or cursor, reads the same ranked rows as the list (complete opportunities with a current score only, never hidden ones), and answers with the configuration in use, the count per quadrant, and at most 1000 points ranked by score. `Truncated` says when more match.
3. **Chart.** The dashboard draws the chart as server-rendered SVG with no script. Each point is a link to the detail; its marker shape names the band (circle Low, square Medium, triangle High, diamond Exceptional) besides its color. Hover and keyboard focus show a ring around the point and its name, score, and both values in a strip above the plot, where no point can cover them. The threshold lines, the names with counts, and the thresholds in use are shown, and a table lists the same points with their quadrant.
4. **Filters.** The page uses the shared filter bar without search by meaning: a semantic query ranks by closeness, which does not fit a chart of all matches.

5. **Chart choice.** This settles the chart library that [ADR 0024](0024-design-system-foundation.md) left to the first chart: none. Charts are server-rendered SVG, which needs no script under the nonce CSP and makes each point a focusable link. Trends use the same approach.

## Consequences

- More than 1000 matching opportunities need narrower filters; the page says so.
- The end-to-end test of REQ-DASH-010 runs in a browser against the Worker build ([ADR 0177](0177-end-to-end-tests-against-the-worker-build.md)).
