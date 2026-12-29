---
title: "0201: Competitor address from the cited result"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-28
related: [REQ-AGENT-004, REQ-AGENT-013, REQ-NFR-006]
---

# 0201: Competitor address from the cited result

- Decision status: Proposed
- Date: 2026-12-28
- Changes: [ADR 0134](0134-real-candidate-steps.md) (what happens to a competitor `Url` that is not in the search results)
- Builds on: [ADR 0129](0129-market-and-competition-search-in-two-steps.md), [ADR 0185](0185-wp4-competition-selects-gemma-on-competition-four.md)

## Context

The Competition step failed an attempt when a competitor's `Url` was not in the search results, and told the model to copy it exactly or set null. On the first day of candidate runs in staging, 2026-12-27, this refused the first answer for 7 of 20 candidates, and 2 candidates ended incomplete after three attempts. Every one of the 12 refused answers had a wrong address:

- In 9 answers, for 4 candidates, the address was close to one in the results or on the site of one: a long address with a part left out or changed.
- In 2 answers the model gave addresses from its own knowledge, such as a vendor's home page.
- In 1 answer, and next to a miscopied address in another, the address was the text `null`, which the contract refuses.

At temperature 0 the model often repeats a miscopied address: both incomplete candidates failed three times on the same one. A cut address would have passed, because it occurs in the full one. The benchmark rounds did not show either, because the golden set does not check addresses.

## Options considered

1. **Correct the address in code.** A verified competitor already cites the number of its result, so the code knows the right address.
2. **A new prompt version that asks for the number only.** Cleaner, but it needs a benchmark round, and `Url` would still be needed for the address of a vendor that a result links to.
3. **Always set an unknown address to null.** Simpler, but it loses the link where the right one is known.

## Decision

Option 1. An address that is in the results, as a result's address or verbatim in its title or snippet, is kept. An address that goes on in the result does not count, unless it ends at a boundary such as `/`, so a site's home page still does. Any other address is replaced without a retry: by the address of the cited result when both have the same host, `www.` aside, and neither holds a user name, and by null otherwise. `Verified`, `Source`, and the evidence do not change.

A link the model invents, or one an injected result plants for another site, is still never stored.

## Consequences

- Of the 12 refused answers, the 2 with the text `null` would still be retried. Both incomplete candidates would have completed.
- On a site with many owners, such as a news site or a code host, the address is that of the cited page, not of the competitor. The evidence already links to the same page.
- The correction leaves no mark in the stored output, so the repair rate of the agent no longer shows miscopied addresses.
