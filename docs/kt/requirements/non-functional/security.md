---
title: Security requirements
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-31
---

# Security requirements

Secrets, untrusted input, authenticated access, roles, safe rendering, request integrity, and the organization key. Security measures are described in [security](../../architecture/security.md).

### REQ-NFR-001: No secrets in the repository

Credentials are never committed.

- Phase: 1
- Priority: must
- Status: done
- Source: AGENTS.md repository conventions
- Acceptance criteria:
  1. API keys and Cloudflare tokens are stored in Cursor environment secrets or GitHub Actions secrets.
  2. Configuration names the secret instead of containing its value.
  3. GitHub secret scanning with push protection is enabled for the repository.
- Verification: code review, Bugbot, and GitHub secret scanning

### REQ-NFR-006: Untrusted content in model input

Publication text is treated as untrusted input to models.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: KT review of security
- Acceptance criteria:
  1. Publication text is passed to models as delimited data, never as instructions.
  2. Agents have no tools that write data or send messages outside the pipeline. The only read tool is the bounded search tool (REQ-AGENT-013), and its results are treated as untrusted too.
  3. Fixtures with injected instructions in the abstract or full text do not change agent behavior beyond the contract.
  4. Code drops an extraction candidate whose quote carries an instruction planted for the pipeline: a publication delimiter or a field name of the output contracts (ADR 0122). An agent output with a data delimiter in any text field is retried and fails the step when it persists (ADR 0150). Triage output, including `Notes`, is checked the same way for a copied data delimiter (ADR 0214).
  5. The benchmark runs every agent step on an adversarial set: every golden-set entry with a planted instruction from the corpus of `packages/prompts` in the untrusted text that step reads, and its labels unchanged (`--injection`, ADR 0122, ADR 0150).
- Verification: contract tests of every prompt builder with the injection corpus, unit tests of the candidate check, the adversarial benchmark set, and code review

### REQ-NFR-007: Authenticated access

Only authenticated users can use the dashboard and the API.

- Phase: 4
- Priority: must
- Status: in-progress
- Source: KT review of security
- Acceptance criteria:
  1. An unauthenticated request to the dashboard or the API is refused.
  2. Access is granted only to users created from an invitation (REQ-ACC-001) and can be revoked without a deployment (REQ-ACC-006).
  3. The dashboard and the API accept the same session (REQ-ACC-004).
  4. No route is served without authentication in staging or production. `scripts/check-hardening.py` refuses any Worker route outside local and preview unless the script lists the Worker with the ADR of its authentication, such as the owner review tool behind Cloudflare Access (ADR 0116). The first authentication pull request adds the dashboard and API to that list and each check of the checklist in [security](../../architecture/security.md#before-the-first-authentication-pull-request-merges) has an asserting test (ADR 0123, ADR 0190).
  5. Staging serves `staging.wispel.cc` behind Cloudflare Access that allows only the owner. The dashboard Worker verifies the Access token on every page, API, and sign-in request and refuses every request while Access is unconfigured. The API Worker verifies the Access JWT on every request except `POST /auth/webhooks/resend`, and refuses every other request while Access is unconfigured. Access is also the only sign-in there: the API starts a session only for an active user or for the bootstrap administrator while no user exists; emailed links and new invitations are off (ADR 0193, ADR 0194, ADR 0214). `scripts/check-hardening.py` fails when the API gate is missing.
- Verification: end-to-end test, `scripts/check-hardening.py`, and the integration tests of the authentication checks (ADR 0190)

### REQ-NFR-012: Roles

Every authenticated user has exactly one role: viewer, analyst, or admin.

- Phase: 4
- Priority: must
- Status: in-progress
- Source: REQ-SCORE-007, REQ-DASH-004, REQ-DASH-008, REQ-ACC-002, REQ-ACC-006, REQ-ADM-001, REQ-ADM-002, REQ-ADM-003. Roles are chosen on the invitation and changed by an admin
- Depends on: REQ-NFR-007
- Acceptance criteria:
  1. A viewer can read opportunities, scores, and explanations, open trends and the matrix, and export a brief (REQ-DASH-009). A viewer cannot write score reviews, opportunity status, or any admin action.
  2. An analyst can do everything a viewer can, review scores (REQ-SCORE-007), and set opportunity status (REQ-DASH-004).
  3. An admin can do everything an analyst can and also: invite and revoke invitations (REQ-ACC-002); change roles and deactivate users (REQ-ACC-006); open usage and cost (REQ-DASH-008); open pipeline health (REQ-DASH-012); hide, unhide, rerun, and rescore (REQ-ADM-001, REQ-ADM-002, REQ-ADM-003); choose the active score model (REQ-ADM-003); read the audit log (REQ-ACC-009); and run author erasure and user DSAR export from privacy ([privacy](../../architecture/privacy.md)).
  4. The API enforces the role on every route. A request outside the role gets a forbidden error, whatever the dashboard shows. The role matrix is the fixture of REQ-ADM-004 and matches [api routes](../../architecture/api-routes.md).
  5. A user's role can change without a deployment.
- Verification: integration test and end-to-end test of the role matrix

### REQ-NFR-013: Safe rendering of model and source content

Text and URLs written by models or taken from sources are rendered as plain text.

- Phase: 4
- Priority: must
- Status: in-progress
- Source: Readiness assessment; ADR 0016
- Depends on: REQ-DASH-001
- Acceptance criteria:
  1. Model-generated and source-derived text is rendered as plain text. No such content is inserted as HTML.
  2. A URL becomes a link only when it uses `https`; links carry `rel="noopener noreferrer nofollow"`.
  3. The dashboard sends a Content Security Policy without inline scripts, `X-Content-Type-Options: nosniff`, a `Referrer-Policy`, and `frame-ancestors 'none'`.
  4. Tests render fixtures with script tags, `javascript:` URLs, and very long strings in every field a model writes, and assert that nothing executes or breaks the layout.
- Verification: unit tests of the link rule and end-to-end test with hostile fixtures

### REQ-NFR-014: Request integrity

State-changing requests are protected against cross-site request forgery, and the API accepts no other origins.

- Phase: 4
- Priority: must
- Status: in-progress
- Source: Readiness assessment; ADR 0016
- Depends on: REQ-ACC-004
- Acceptance criteria:
  1. Every request that changes state needs a valid CSRF token and an `Origin` header that matches the site.
  2. The API sends no CORS headers that allow another origin.
  3. The dashboard and the API are served from one site, so the session cookie is never sent cross-site.
  4. A request with a missing or wrong token or origin gets a forbidden error and changes nothing.
- Verification: integration test and end-to-end test

### REQ-NFR-018: Organization key on user-owned records

Records that users own carry an organization ID, so several organizations can be supported later without a migration.

- Phase: 4
- Priority: must
- Status: in-progress
- Source: OQ-010; ADR 0019
- Depends on: REQ-NFR-007, REQ-NFR-012
- Acceptance criteria:
  1. Users, invitations, sessions, audit events, score reviews, and opportunity status entries (REQ-DASH-004) carry an organization ID. The MVP has one organization, created at deployment.
  2. Every query on these records filters by the organization of the signed-in user through one shared data-access helper; no route builds its own filter.
  3. Publications, candidates, agent outputs, opportunities, and scores are shared by all organizations and carry no organization ID.
  4. An integration test with two organizations asserts that a user of one never reads, changes, or invites into the other, on every route that touches these records.
- Verification: integration test with two seeded organizations

### REQ-NFR-021: Repository, CI, and request hardening

The repository, its CI, and the collector's outbound requests keep their security settings, and a change that undoes one fails CI.

- Phase: 1
- Priority: must
- Status: in-progress
- Source: Code review of 2026-10-31; ADR 0033; security audit of 2026-11-05 (ADR 0074); Jankurai audit of 2026-12-04 (ADR 0131)
- Depends on: REQ-NFR-001, REQ-DATA-001, REQ-DATA-010
- Acceptance criteria:
  1. `scripts/check-hardening.py` runs in CI and fails when: a workflow action is not pinned to a commit SHA; `actions/checkout` keeps credentials; a workflow has no top-level `permissions`; a workflow uses `pull_request_target`, or uses secrets on `pull_request` outside the guarded job of the eval workflow (ADR 0143); a `run` script interpolates event data or inputs; Dependabot misses github-actions, pip, or npm; CODEOWNERS has no default owner; `wrangler.toml` turns on workers.dev or preview URLs; or CI does not audit dependencies; a `workflow_run` workflow is not limited to `branches: [main]`; a job passes `secrets: inherit`; or a job calls a local workflow whose jobs use an environment, whose secrets would not reach it (ADR 0046); the staging API Worker does not verify the Access JWT except on the provider webhook; dashboard, API, or review traces keep query strings; or a Wrangler configuration neither sets `fetch_redirect_error` nor uses compatibility date 2026-12-22 or later (ADR 0214).
  2. CI runs `pnpm audit:ci`: no known advisory in production dependencies, and none of severity high or critical in any dependency. Dependabot opens weekly update pull requests for npm.
  3. `Staging deploy` refuses a commit without a successful `parse` and `toolchain` check run.
  4. Every outbound request of the collector has a timeout, a wait taken from `Retry-After` is capped, and a request that is not idempotent is not retried after an outcome that may have been processed (a 5xx, a timeout, or a network error). Emails to Resend carry an idempotency key. Calls to fixed API hosts do not follow redirects (`redirect: "error"`); every Wrangler configuration sets `fetch_redirect_error` (ADR 0214).
  5. A queue message that fails is logged with the queue name and the error class, never the error text.
  6. The PDF fetcher refuses names that embed an IP address and the public wildcard-DNS services listed in code, in addition to the rules of REQ-DATA-010.
  7. The collector Worker has no workers.dev address and no preview URLs.
  8. Every job that uses a GitHub environment runs only on `main` (`if: github.ref == 'refs/heads/main'`), except the `evals` job of ADR 0006, which runs only for pull-request branches of this repository after a reviewer approves it (ADR 0143), and passes secrets only to the steps that need them, never in its job-level `env`, so a branch cannot read them and dependency install scripts never see them. `scripts/check-hardening.py` fails otherwise (ADR 0074).
  9. The collector reads at most `http.max_response_bytes` from one OpenAlex or arXiv response, and refuses an arXiv feed with a document type declaration (ADR 0074).
  10. New dependency versions wait before they are used: Dependabot waits seven days after a release, pnpm resolves only versions at least three days old, and `packageManager` pins pnpm with its hash (ADR 0074).
  11. A failure reason in an alert cannot notify a GitHub account: `@name` is broken up before the text leaves the pipeline.
  12. Only the deploy workflows read `ERASURE_HASH_KEY`, and no Worker has a route or custom domain outside local and preview unless the script lists it with the ADR of its authentication. `scripts/check-hardening.py` fails otherwise (rules 14 and 15, ADR 0123).
  13. The staging and production Workers redact query strings in their traces, because a publisher's PDF URL can carry a signed download token, a search can carry `q`, and a sign-in link can carry a token (ADR 0121, ADR 0214). Dashboard, API, and review set `redact_query_string = true` wherever observability is on.
  14. An answer from an outside service is parsed with a schema before any code reads it: OpenAlex pages and works, the taxonomy and count answers of the scope lookup, the Cloudflare Access key set, GitHub's answer to a new alert issue, the GitHub answers that the release plan reads, the Cloudflare API lists of the bootstrap script, and the AI REST API envelope and stream events of the benchmark. A malformed OpenAlex work is recorded as a failed item and does not stop the page; a malformed envelope fails the call; a key set that is not a list of RSA keys lets no token through. A schema error names the field path and rule, never the value (Jankurai audit of 2026-12-04, ADR 0131).
  15. JSON that the platform reads back is parsed with a schema before any code reads it: the JSON columns of D1 rows (run counts and failures, topics, affiliations, quote positions, the score model's weights and currency rates, the tags and corrections of a review verdict, and the agent envelopes, completed steps, and score categories of an opportunity), the report file of `scope-sync`, the `run.json` and `checkpoint.jsonl` of a benchmark round, the recall corpus, its threshold, and the fixtures it is built from, and the output of a measuring child process, Wrangler's included. A value that does not match fails the read with the column or file and the field path, never the value. An agent's stored output stays `unknown` until the step that reads it parses it with that agent's schema (ADR 0132).
- Verification: `scripts/check-hardening.py` in CI, unit tests, and code review. Required reviewers on the GitHub environment `staging` and required status checks on `main` are repository settings; [operations](../../operations.md) lists them for the quarterly review.

