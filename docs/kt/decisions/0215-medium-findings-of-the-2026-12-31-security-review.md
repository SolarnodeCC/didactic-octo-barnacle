---
title: "0215: Medium findings of the 2026-12-31 security review"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-31
related: [REQ-NFR-006, REQ-NFR-007, REQ-NFR-013, REQ-NFR-021, REQ-DATA-007, REQ-DASH-001, REQ-DASH-009, REQ-PROC-008]
---

# 0215: Medium findings of the 2026-12-31 security review

- Decision status: Accepted
- Date: 2026-12-31
- Changes: REQ-NFR-006 (criterion 4), REQ-NFR-007 (criterion 5), REQ-NFR-021 (criteria 1, 4, and 13), REQ-DATA-007 (criterion 5), REQ-DASH-001 (criterion 1), REQ-DASH-009 (criterion 7), [security](../architecture/security.md), [triage](../agents/triage.md)
- Builds on: [ADR 0121](0121-redact-query-strings-in-traces.md), [ADR 0122](0122-hard-checks-against-planted-instructions.md), [ADR 0150](0150-evidence-check-and-adversarial-sets-for-every-agent.md), [ADR 0194](0194-staging-signs-in-with-cloudflare-access.md)

## Context

The security review of 2026-12-31 recorded five Medium findings in the implemented code. Staging already puts Cloudflare Access in front of the dashboard, redacts query strings on the pipeline Worker, and checks planted instructions on extraction and the candidate agents. The API, the other product Workers, triage, and identifier ingest lagged those controls.

## Options considered

1. **Close each Medium finding in code and configuration, and make the hardening check fail when a later change undoes the configuration.**
2. **Rely on the missing public API route and the dashboard Access gate.** Rejected: a later route, workers.dev, or a second binding would make a session cookie enough.
3. **Reject any triage whose abstract looks like an instruction.** Rejected for the same reason as ADR 0122: papers about prompt injection quote those phrases.

## Decision

Option 1.

1. **Access on the API.** On staging, `apps/api` verifies the Access JWT on every request except `POST /auth/webhooks/resend`. Data and admin routes still need a session. `scripts/check-hardening.py` fails when that gate is missing, and the comment of rule 15 matches the code.
2. **Redirects.** Calls to fixed API hosts use `redirect: "error"`. Every Wrangler configuration sets `fetch_redirect_error`. The PDF fetcher keeps `redirect: "manual"` and rechecks each hop.
3. **Query strings.** Dashboard, API, and review set `redact_query_string = true` on staging observability. Production has no section yet; the hardening check will require the same setting when it appears.
4. **Triage output.** `runTriageStep` runs `plantedInstructionChecks` on the model output, so `Notes` that copy a publication or search-results delimiter are retried. Field names stay allowed in `Notes`, because the prompt asks for the deciding signals by name (ADR 0150).
5. **Identifiers.** Ingest stores a DOI or arXiv id only when it matches the strict shape. Any other value is stored as null and named in `MissingFields`. The dashboard, the brief, and the review tool link only a shaped identifier. The brief HTML-escapes the `href`.

## Consequences

- A stolen session cookie is not enough to call the staging API without Access.
- An upstream 302 no longer sends credentialed traffic to another host.
- Search queries and, later, magic-link tokens stay out of dashboard, API, and review traces.
- A planted delimiter in triage `Notes` no longer becomes a stored decision. The boolean signals still rest on the model's reading; the adversarial set remains the measure of that.
- Hostile or malformed identifiers stay out of D1 link fields and out of source links.
