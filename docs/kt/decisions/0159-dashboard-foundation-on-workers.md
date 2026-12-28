---
title: "0159: The dashboard foundation on Workers: versions, a nonce policy, and the Worker edge"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-NFR-022, REQ-NFR-013, REQ-NFR-014, REQ-DASH-006, REQ-DASH-014, REQ-ACC-003, REQ-ACC-004]
---

# 0159: The dashboard foundation on Workers: versions, a nonce policy, and the Worker edge

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Changed by: [ADR 0182](0182-staging-product-site.md) (the dashboard also runs on staging) and [ADR 0186](0186-remaining-admin-surfaces-and-availability-probe.md) (account creation is at `/welcome`)
- Builds on: [ADR 0012](0012-dashboard-on-workers-with-opennext.md), [ADR 0016](0016-web-output-safety-and-request-integrity.md), [ADR 0024](0024-design-system-foundation.md), [ADR 0153](0153-accounts-core-before-the-hostnames.md)

## Context

WP5 of [phase 4](../phase-4/build-plan.md#wp5-dashboard-foundation) starts the dashboard. ADR 0012 asks to verify the OpenNext adapter's support for the chosen Next.js version first and to record the pinned versions. Three findings of a prototype on 2026-12-14 shape the rest:

- The Next.js App Router hydrates every page with inline scripts, so the policy of [security](../architecture/security.md#content-security-policy), `script-src 'self'`, breaks every page. Next.js supports a per-request nonce instead.
- In Next.js 16 the request hook (`proxy.ts`) runs on the Node.js runtime only, and the OpenNext adapter calls Node.js middleware experimental and not maintained.
- The API Worker must see the browser's own Origin, cookies, and CSRF header (REQ-NFR-014), and the dashboard and the API must be one site (ADR 0012, ADR 0016).

## Decision

1. **Versions.** Next.js 16.5.1, `@opennextjs/cloudflare` 1.21.0 (it supports Next.js 15.5.29 and later 15.x, and 16.4.5 and later), React 19.3.1, and Tailwind CSS 4.3.5, pinned exactly in `apps/dashboard/package.json`. These are the versions of the start; that file holds the current ones. The App Router.
2. **A nonce policy.** Every page response carries a fresh 16-byte nonce: `script-src 'self' 'nonce-…' 'strict-dynamic'`, with the rest of the policy unchanged plus `object-src 'none'`. No script without the nonce runs, so injected markup still cannot run a script; `'unsafe-inline'` never appears in `script-src`. Every page is rendered per request, which the nonce needs.
3. **The Worker edge.** `apps/dashboard/worker.ts` is the Worker's entry (left out of the type check, because the build output it imports exists only after the build) and wraps the OpenNext build with `src/edge.ts`. The edge forwards `/api/` and `/auth/` unchanged to the API Worker through the service binding `API`, so both are one site; sets the policy and the security headers on every page; and passes the policy to Next.js on the request, which puts the nonce on its scripts. Next.js's own `proxy.ts` is not used.
4. **The session.** A page reads the session with `GET /auth/me` through the binding with the browser's cookies, and parses the answer. With no session it redirects to `/sign-in`, which says the session ended only when the session cookie was still there. The requested page waits in the cookie `__Host-roi_next` (one hour, a path of this site only) while the sign-in link is on its way, and the edge sends `/` there once after sign-in (REQ-DASH-014 AC2).
5. **The foundation's pages.** Sign-in, account creation for an invited person, the signed-in shell with sign-out, a not-found page that reads the same for a page that does not exist and one the user may not see, and error pages that show the Next.js digest as the reference and no stack trace. The design tokens of ADR 0024 are Tailwind theme values; the primitives are `Page`, `EmptyState`, `ErrorState`, `ScoreBadge`, `SourceText`, and `ExternalLink`. `DataTable`, `FilterBar`, and `ConfirmDialog` come with the opportunity views (WP6).
6. **The accessibility check.** The integration tests render every view with React's server renderer and run axe-core in jsdom with the WCAG 2.2 A and AA rules, with hostile user names and source text. Rules that need a layout engine, such as color contrast, return as incomplete there; an end-to-end check in a browser against the Worker build covers them ([ADR 0177](0177-end-to-end-tests-against-the-worker-build.md)).
7. **Local and preview only.** The dashboard has a `local` and a `preview` environment and no route, like the API, until OQ-035 names the hostnames.

## Consequences

- [Security](../architecture/security.md#content-security-policy) states the nonce policy, and the [technology stack](../architecture/technology-stack.md) the pinned versions.
- The fonts of ADR 0024 are served as self-hosted variable fonts under `font-src 'self'` since [ADR 0176](0176-self-hosted-variable-fonts.md).
- Account creation asks to accept the terms and the privacy notice by version; the legal pages that show them need no approved text on a non-commercial platform ([ADR 0178](0178-legal-texts-need-no-approval-for-a-non-commercial-platform.md)).
- Upgrading Next.js needs the adapter's support for the new version and a check that the nonce still reaches every script.
