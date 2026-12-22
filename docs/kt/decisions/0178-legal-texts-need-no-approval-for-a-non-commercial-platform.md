---
title: "0178: The legal texts need no owner approval or legal review, because the platform is non-commercial"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-ACC-011, REQ-ACC-003, REQ-NFR-016]
---

# 0178: The legal texts need no owner approval or legal review, because the platform is non-commercial

- Decision status: Accepted by the owner on 2026-12-22
- Date: 2026-12-16
- Changes: [ADR 0173](0173-legal-pages-as-drafts-with-a-support-variable.md) decision 2, and launch question 6 of the [legal review brief](../legal/review-brief.md)
- Builds on: [ADR 0173](0173-legal-pages-as-drafts-with-a-support-variable.md)

## Context

ADR 0173 shipped the terms, the privacy page, and the support page as marked drafts, and the launch checklist waited for the owner's approval of their text and for a legal review (launch question 6). On 2026-12-16 the owner decided that the platform will not be commercial, and asked to set the legal texts to not applicable.

## Decision

1. **Not applicable.** Launch question 6 of the legal review brief (draft or approve terms of use, privacy policy, author notice, and support contact text) is not applicable. The launch checklist and the phase 4 exit evidence no longer wait for an approved text.
2. **The pages stay.** `/legal/terms`, `/legal/privacy`, and `/support` stay, linked from every footer and from the create-account screen, with the version of the terms stored on each account (REQ-ACC-003). The facts on the privacy page stay too: what is stored, the processors, the retention periods, and the note to authors of publications. A test still fails when the page and [privacy](../architecture/privacy.md) differ.
3. **No approval flag.** The `Approved` flag of `apps/dashboard/src/lib/legal.ts` is removed. Instead of the draft note, the terms and privacy pages say that the platform is a non-commercial research tool for invited users, that the page describes how it works, and that it is not a commercial contract and has had no legal review.
4. **Support address.** `SUPPORT_EMAIL` stays a Worker variable (ADR 0173). Without it the support page says that support is not set up.

## Not changed

- The GDPR baseline of [privacy](../architecture/privacy.md) stays: the platform treats GDPR as binding, because it stores the name and email address of its users and the names of authors of publications. A non-commercial purpose does not remove those duties, and the erasure process (REQ-NFR-016) and the author notice of the phase-2 gate answer 5 stay.
- Launch questions 7 to 12 of the legal review brief (retention periods, the processing agreements, transient processing of full text, Semantic Scholar, and Tavily's storage terms) stay open. Question 10 and the commercial-use questions 1 and 2 were answered or asked for a commercial platform; the owner decides whether they need another look.

## Consequences

- REQ-ACC-011 no longer needs a review of the privacy policy; its verification is the tests.
- If the platform ever becomes commercial, the owner reopens this ADR, and the pages again need a reviewed text.
