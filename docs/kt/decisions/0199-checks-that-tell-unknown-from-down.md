---
title: "0199: Checks that tell unknown from down"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-NFR-017, REQ-NFR-019, REQ-NFR-020]
---

# 0199: Checks that tell unknown from down

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-27
- Changes: [ADR 0186](0186-remaining-admin-surfaces-and-availability-probe.md) (what the availability probe counts)

## Context

Since 2026-12-23 the staging product sits behind Cloudflare Access. Without a working service token the availability probe got the Access login page (302) and counted it as an outage. The alert reported an availability far below the target, while nothing had measured the product, and a real outage would not have stood out.

On 2026-12-27 `Staging bootstrap` created a Vectorize metadata index, saw it in a list, and failed two seconds later because the next list left it out. A few minutes later the index was there.

## Decision

1. A redirect to a `cloudflareaccess.com` login page is not a sample. The probe stores no row for it and raises `availability-unmeasured`, which says whether the token is absent or refused. Any other redirect still counts as a failure.
2. `Staging deploy` warns when one of the two Access secrets is missing.
3. A drift check that can fail a workflow (`--fail-on-drift`) lists again every 10 seconds for at most a minute while metadata indexes are all that is missing. Any other missing resource fails at once.

## Consequences

- Rows stored before this change stay, so the share of December 2026 keeps the false failures. It starts clean on 1 January.
- A metadata index that is really missing fails the drift check a minute later than before.
