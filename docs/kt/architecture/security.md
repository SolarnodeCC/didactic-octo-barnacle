---
title: Security and data protection
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-31
related: [REQ-ACC-001, REQ-ACC-004, REQ-NFR-001, REQ-NFR-006, REQ-NFR-007, REQ-NFR-009, REQ-NFR-011, REQ-NFR-012, REQ-NFR-013, REQ-NFR-014, REQ-NFR-015, REQ-NFR-016, REQ-NFR-021, REQ-DATA-010, REQ-AGENT-013, REQ-REV-005]
---

# Security and data protection

## Threats and controls

| Threat | Control | Requirement |
|---|---|---|
| Instructions hidden in a paper or search result steer an agent (prompt injection) | Paper text and search results are delimited data; agents have no write tools; the search tool is bounded and read-only; output is validated against the contract; quotes must be verbatim, and code drops a candidate that quotes a planted instruction; an agent or triage output with a data delimiter is retried; every prompt is tested with the injection corpus, and every agent has an adversarial set (ADR 0122, ADR 0150, ADR 0215) | REQ-NFR-006, REQ-AGENT-013 |
| Model output runs script or links to a hostile site in the dashboard | Plain-text rendering, https-only links, strict CSP (ADR 0016) | REQ-NFR-013 |
| A cross-site page triggers a state-changing request | CSRF token, `Origin` check, one site for dashboard and API, no CORS (ADR 0016) | REQ-NFR-014 |
| Fetching a PDF or page reaches an internal address or a hostile file | The one PDF fetcher (ADR 0029): `https` and public host names only, each redirect checked, size and time limits, content-type and magic-byte check; in staging and production only allowlisted hosts, failing closed (ADR 0119) | REQ-DATA-010, REQ-AGENT-013 |
| A forged bounce or complaint event from the email provider | Webhook signature verification and replay window | REQ-ACC-007 |
| A leaked API key or Cloudflare token | Secrets only in Cursor environment secrets or GitHub Actions secrets; secret scanning with push protection; least-privilege tokens per environment; only the deploy workflows read `ERASURE_HASH_KEY` (rule 14, ADR 0123) | REQ-NFR-001, REQ-NFR-016 |
| Model spending runs away | Daily budget and per-run cost reporting through AI Gateway; Authenticated Gateway on every gateway, checked by the bootstrap drift check before each staging deploy (ADR 0120) | REQ-NFR-005, REQ-NFR-003 |
| Unauthorized access to opportunities | Invitation-only accounts and authentication in front of the dashboard and the API; until that exists, no route outside local and preview for a Worker without authentication (`check-hardening` rule 15, ADR 0123). Staging signs in with Cloudflare Access, which allows only the owner; the dashboard Worker verifies the Access token on every request, and the API verifies it on every request except the provider webhook (ADR 0193, ADR 0194, ADR 0215) | REQ-NFR-007, REQ-ACC-001 |
| Unauthorized access to the owner review tool | Cloudflare Access allows only the owner on `review.wispel.cc`, and the Worker verifies the Access token (signature, audience, issuer, expiry) on every API request; it refuses all requests while unconfigured (ADR 0116) | REQ-REV-005 |
| Mass signup or token guessing | No public registration; rate limits; 128-bit tokens stored as hashes | REQ-ACC-002, REQ-ACC-005 |
| Secrets exposed to untrusted code in CI | Pull request jobs run without secrets; live evals only for branches in this repository, in a protected `evals` environment that requires reviewer approval (ADR 0006) | REQ-TEST-003, REQ-TEST-004 |
| Redistribution of copyrighted papers | License recorded per document; PDFs stored and served only when the license allows it | REQ-DATA-010 |
| Vulnerable dependencies | Dependabot for npm, pip, and GitHub Actions; pinned versions; `pnpm audit:ci` in CI (ADR 0033) | REQ-NFR-021, see [CI gates](../test/ci-gates.md) |
| A CI or deploy change weakens the pipeline's own security | `scripts/check-hardening.py` fails the pull request: SHA-pinned actions, no stored checkout token, least-privilege `permissions`, no `pull_request_target`, no script injection, default code owner, environment jobs only on `main` (the guarded eval job of ADR 0143 excepted) with secrets scoped to steps; staging deploys only after green checks (ADR 0074) | REQ-NFR-021 |
| A signed download token in a PDF URL is kept in traces | Staging and production redact query strings in Workers Observability on the pipeline, dashboard, API, and review Workers; log lines name the host only (ADR 0121, ADR 0215) | REQ-NFR-008, REQ-NFR-021 |
| An outbound call follows a redirect to another host | Fixed API hosts use `redirect: "error"`; every Wrangler configuration sets `fetch_redirect_error`; the PDF fetcher still rechecks each hop (ADR 0215) | REQ-NFR-021 |
| A hostile DOI or arXiv id becomes a source link | Ingest stores only identifiers of the strict shape; dashboard, brief, and review link only those values; the brief HTML-escapes the `href` (ADR 0215) | REQ-DATA-007, REQ-DASH-001, REQ-DASH-009, REQ-NFR-013 |
| A hung or hostile upstream stalls the Worker, or a retry duplicates an alert | Timeout per request, capped `Retry-After`, capped response size, no XML document type declarations, no retry of a non-idempotent request after an unclear outcome, Resend idempotency key (ADR 0074) | REQ-NFR-021 |
| A malformed or hostile answer from an outside service is read as trusted data | Every outside answer is parsed with a schema before use; a bad OpenAlex work fails alone, a bad envelope fails the call, and errors name fields, never values | REQ-NFR-021 |
| A hijacked release of a dependency or of pnpm reaches CI or the Worker | Dependabot cooldown of seven days, pnpm `minimumReleaseAge` of three days, `packageManager` pinned with its hash, lockfile installs only (ADR 0074) | REQ-NFR-021 |

## PDF fetcher

`apps/pipeline/src/documents` holds the only code that downloads PDFs. It accepts `https` on port 443 and public host names; it refuses IP addresses in any notation, names that embed an IP address (dotted or dashed IPv4, an 8-digit hex label that decodes to a non-public IPv4 address, or IPv6 written with dashes), public wildcard-DNS and DNS-rebinding services such as `nip.io` and `rbndr.us`, the platform's own domain `wispel.cc` and its subdomains (ADR 0026; refused even when allowlisted, because a PDF URL comes from metadata that outside authors control), any name with a `localhost` label (such as `localhost.example.org`), single-label names, and names ending in `.local`, `.internal`, `.lan`, or `.home.arpa`. It follows at most three redirects and checks each target again, reads at most `pdf.max_bytes`, stops at `pdf.timeout_ms`, and accepts a file only when it is served as `application/pdf` and starts with `%PDF-`. Workers cannot resolve DNS, so a public name that points to a private address is not detected by the Worker; Cloudflare does not route a Worker's requests to its own internal network. The URL and license always come from the stored source record, never from a queue message.

In staging and production the fetcher also needs the host to be on an allowlist (ADR 0119): the proven hosts in `apps/pipeline/src/documents/pdf-proven-hosts.json`, which have each served a stored PDF and match by exact name only (some are shared storage such as `<bucket>.s3.amazonaws.com`), and `pdf.allowed_hosts`, which matches subdomains too. The check applies to the first URL and to every redirect target. A refused host is logged as `document.refused` with `host` and, for a redirect, `refusedHost`; review those names and add a host through a pull request ([operations](../operations.md#runbooks)). Any environment name other than `local` or `preview` gets the allowlist, and an empty one refuses every host. Local and preview fetch any public host.

## Authentication

Accounts exist by invitation only (ADR 0011). An administrator invites an email address; the invited person opens the emailed link, creates an account, and later signs in with one-time links sent through Resend. No passwords and no third-party identity providers are used. Staging replaces that flow with Cloudflare Access, and the API exchanges the verified Access token for a product session (ADR 0194). On staging the API also verifies that token on every later request except the provider webhook (ADR 0215).

Threat notes for the custom magic-link path (no auth library): token guessing is mitigated by 128-bit entropy and hashing; mail-scanner prefetch is mitigated by Continue (REQ-ACC-004); session fixation is mitigated by rotating the session on Continue; CSRF uses double-submit cookie plus Origin (REQ-NFR-014, [api routes](api-routes.md)). MFA and SSO are out of MVP scope and need a new ADR if required.

| Control | Requirement |
|---|---|
| Account only from a valid invitation | REQ-ACC-001, REQ-ACC-002 |
| Random tokens, stored as hashes, short expiry, single use | REQ-ACC-002, REQ-ACC-004 |
| Same response for known and unknown email addresses, and a constant-time token comparison | REQ-ACC-004 |
| Rate limits on link requests and token use | REQ-ACC-005 |
| Roles and immediate revocation | REQ-ACC-006 |
| Verified sending domain, bounce handling, no link tracking | REQ-ACC-007 |
| Audit log without tokens | REQ-ACC-009 |
| Links survive mail scanners: the token is consumed on an explicit Continue | REQ-ACC-004 |
| Terms, privacy policy, and named processors | REQ-ACC-011 |

Users have one of three roles, viewer, analyst, or admin, set on the invitation and enforced by the API (REQ-NFR-012). The data API is read-only apart from score review and opportunity status (ADR 0021); sign-in, account, and admin routes are separate and each declares its roles (ADR 0018, REQ-API-005, REQ-ADM-004). Route paths and the CSRF issuance endpoint are in [api routes](api-routes.md). Rate limits and global limits live in a Durable Object (ADR 0017). Multi-tenancy and organization profiles are later work (REQ-DASH-005). User-owned records carry an organization ID from the start so that later work does not need a migration (ADR 0019, REQ-NFR-018).

### Before the first authentication pull request merges

The sign-in, session, and CSRF code is written without a library (ADR 0011), so each check below has an asserting test, which replaces the dedicated security review of ADR 0123 ([ADR 0190](../decisions/0190-tests-replace-named-reviews-where-possible.md)):

- tests show the same response and similar timing for known and unknown email addresses, and a constant-time comparison of token hashes (REQ-ACC-004);
- a token is consumed only by the explicit Continue, never by a GET that a mail scanner can prefetch, and the session is rotated on Continue (REQ-ACC-004);
- the session cookie uses the `__Host-` prefix with `Secure`, `HttpOnly`, and `SameSite=Lax`, and every state-changing route checks `Origin` and the CSRF token (REQ-NFR-014);
- rate limits on link requests and token use are tested (REQ-ACC-005);
- the read route of ADR 0058 stays out of staging and production, and the pull request adds only Workers behind authentication to `AUTHENTICATED_ROUTES` of `check-hardening` rule 15.

## Content Security Policy

The owner review tool (REQ-REV-005, ADR 0116) sends this CSP (REQ-NFR-013, ADR 0016):

```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'
```

The dashboard sends the same policy with a fresh nonce per response in `script-src`, because Next.js hydrates its pages with inline scripts, and adds `object-src 'none'` (ADR 0159):

```text
default-src 'self'; script-src 'self' 'nonce-<per response>' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'
```

`unsafe-inline` for style is allowed only while the design system (ADR 0024) has no extracted CSS nonce path; `unsafe-inline` never appears in `script-src`. Also send `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy` disabling camera, microphone, and geolocation.

## Personal data

- **Authors**: names, ORCIDs, and affiliations come from public scholarly records. They are stored to show provenance and are not used to profile people (REQ-NFR-009). Only these fields are stored: `author.display_name`, `author.orcid`, `authorship.affiliation`, and `authorship.affiliations_json`, plus `publication.title_author_key`, which is derived from the first author's name; a test fails when a new person-related column appears (REQ-NFR-009). The lawful basis, notice, and erasure process are in [privacy](privacy.md) (REQ-NFR-016).
- **Users**: name and email address, sign-in records, the role, the score reviews they write (REQ-SCORE-007), and the status notes they write (REQ-DASH-004). Users can delete their account (REQ-ACC-008). Resend processes email addresses to deliver invitations and sign-in links (ADR 0011). Usage and cost records are per pipeline run and agent, never per user (REQ-NFR-011).
- **Model providers**: publication text and agent prompts are sent to model providers. No user data is sent. Check the provider's data retention terms before going live (see the [legal review brief](../legal/review-brief.md)). Retention periods for all data classes are in [privacy](privacy.md) (REQ-NFR-015).

## Model providers

- All calls go through AI Gateway (REQ-NFR-003), which is the single place to log, rate-limit, and switch providers.
- Each gateway has Authenticated Gateway turned on (ADR 0074), so a request over HTTP needs a gateway token in `cf-aig-authorization`. The Worker calls through its Workers AI binding, which Cloudflare authenticates within the account, so the Worker holds no gateway token. Bootstrap creates each gateway with authentication on, and its drift check fails `Staging deploy` and `Staging scheduled checks` when a gateway of the environment has it off or does not report it (ADR 0120). Cloudflare does not let authentication be turned off again once it is on.
- Provider keys are stored as secrets of the gateway or the Worker, never in code.
