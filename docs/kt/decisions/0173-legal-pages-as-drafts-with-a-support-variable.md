---
title: "0173: The legal pages ship as marked drafts, and the support address is a Worker variable"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-ACC-011, REQ-ACC-003, REQ-NFR-015, REQ-NFR-013]
---

# 0173: The legal pages ship as marked drafts, and the support address is a Worker variable

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-15
- Builds on: [ADR 0159](0159-dashboard-foundation-on-workers.md)

## Context

REQ-ACC-011 asks for the terms, the privacy policy, and a support contact, linked from every page and from the create-account screen, with the processors and retention periods named. ADR 0159 left the legal pages open until the owner approves their text, and the launch checklist in [operations](../operations.md#launch-checklist) needs that text published. No support address has been chosen, and an address in the repository would be a guess.

## Decision

1. **Pages.** The dashboard serves `/legal/terms`, `/legal/privacy`, and `/support` as public pages (screens.md row 18). The footer of every page links all three, and the create-account checkbox links the terms and the privacy policy it accepts.
2. **Draft text.** (Changed on 2026-12-16 by [ADR 0178](0178-legal-texts-need-no-approval-for-a-non-commercial-platform.md): the platform is non-commercial, the `Approved` flag is gone, and the pages say what they are.) The text lives in `apps/dashboard/src/lib/legal.ts` with a version, a date, and an `Approved` flag. While the flag is false, each page shows a note that the text waits for the owner's approval and legal review. Approving the text means editing it, setting the flag, and raising the version when the terms change.
3. **One source for the facts.** The privacy page lists the processors and retention periods of [privacy](../architecture/privacy.md), and an integration test fails when the two tables differ in rows or in their durations. The terms version on the page must equal the API's default `AUTH_TERMS_VERSION`, which is stored with each new account (REQ-ACC-003).
4. **Support address.** The dashboard Worker reads `SUPPORT_EMAIL`. Only a plain address becomes a `mailto:` link; without one the support page says that support is not set up and points to the organization's administrator.

## Consequences

- The launch item "Terms, privacy policy, author notice, and support contact published" needs `SUPPORT_EMAIL` set for the environment; the text needs no approval since [ADR 0178](0178-legal-texts-need-no-approval-for-a-non-commercial-platform.md).
- A change of a retention period or a processor in the privacy document fails the dashboard tests until the privacy page follows.
