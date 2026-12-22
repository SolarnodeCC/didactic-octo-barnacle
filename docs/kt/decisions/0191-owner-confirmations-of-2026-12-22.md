---
title: "0191: The owner accepts the lawful basis of author data and the retention periods, and chooses the support address"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-NFR-015, REQ-NFR-016, REQ-NFR-019, REQ-ACC-008, REQ-ACC-011]
---

# 0191: The owner accepts the lawful basis of author data and the retention periods, and chooses the support address

- Decision status: Accepted
- Date: 2026-12-22
- Changes: launch question 7 of the [legal review brief](../legal/review-brief.md), which [ADR 0178](0178-legal-texts-need-no-approval-for-a-non-commercial-platform.md) had left open
- Builds on: [ADR 0171](0171-daily-retention-job.md), [ADR 0173](0173-legal-pages-as-drafts-with-a-support-variable.md)

## Context

[Privacy](../architecture/privacy.md) marked the lawful basis for author data and the retention periods as waiting for legal. For author data that was out of date: question 5 of the legal review brief (legitimate interest, a public notice, and erasure on request) was reported as approved on 2026-11-06. No support address had been chosen.

## Decision

The owner answered on 2026-12-22:

1. **Lawful basis of author data.** Legitimate interest, with the assessment in [privacy](../architecture/privacy.md), is accepted.
2. **Retention periods.** The periods in the retention table are accepted without a legal review. The owner accepts this risk: the GDPR baseline also binds a non-commercial platform.
3. **Support address.** `support@wispel.cc`. `SUPPORT_EMAIL` is set only once the domain can receive mail. On 2026-12-22 `wispel.cc` has no MX record, so a request to erase personal data would bounce, while the page without an address still points to the administrator.

The owner also confirmed two reviews, recorded in [named reviews](../test/named-reviews.md): the text of the privacy page, and the permission of `ALERT_GITHUB_TOKEN`.

## Not changed

- The lawful basis of user data, the transfers outside the EU, and launch questions 8 to 11 stay open.

## Consequences

- A changed period or basis needs a new decision by the owner.
- When mail to `support@wispel.cc` arrives, `SUPPORT_EMAIL` is added to the staging environment of `apps/dashboard/wrangler.toml`.
