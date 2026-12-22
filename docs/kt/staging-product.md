---
title: Staging product deploy
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-22
related: [REQ-NFR-007, REQ-NFR-022, REQ-ACC-001, REQ-ACC-007]
---

# Staging product deploy

The dashboard and the data API are deployed to staging at `staging.wispel.cc` by `.github/workflows/product-deploy.yml`, which runs `ops/ci/product-deploy.sh` (by hand, from `main`, environment `staging`, [ADR 0182](decisions/0182-staging-product-site.md)). The API Worker has no public route. The dashboard forwards `/api/` and `/auth/` to it. Preview and production hostnames stay open (OQ-035). The Wrangler version message is `Deploy-<sha>`, with no spaces: the dashboard deploy goes through OpenNext, which re-invokes Wrangler in a shell and would split a longer message into extra arguments.

Run `Staging deploy` first, so the staging database has the current migrations. Then run `Product deploy`.

Before the first deploy, the owner:

1. Sets the GitHub environment variable `STAGING_BOOTSTRAP_ADMIN_EMAIL` to the address that may claim the first admin account. The workflow stops when it is missing. The address is not stored in the repository.
2. Confirms that `RESEND_API_KEY` is set in the secrets of the environment `staging`. Account mail sends from `sign-in@qesto.cc`.
3. Gives the staging `CLOUDFLARE_API_TOKEN` the permission to edit Workers routes on the `wispel.cc` zone, so the deploy can attach `staging.wispel.cc`.
4. Optionally sets `RESEND_WEBHOOK_SECRET`. Without it, `POST /auth/webhooks/resend` answers 404. The webhook URL is `https://staging.wispel.cc/auth/webhooks/resend`.
5. Confirms that `ERASURE_HASH_KEY` is set in the secrets of the environment `staging`. `Product deploy` uploads it to the API Worker so an admin can erase an author (ADR 0186).

After the deploy, the bootstrap address requests a sign-in link at `https://staging.wispel.cc/sign-in`. That request creates the first admin invitation while the organization has no user (ADR 0153). An admin rerun stays unavailable until the pipeline Worker binds the candidate Workflow.

`Product deploy` first succeeded on 2026-12-21 from `4798324`. An anonymous `GET /api/v1/opportunities` then answered 401. The first admin invitation was requested the same day. The Worker then called Resend with `fetch` detached from the global scope, so the send failed with an illegal invocation and the invitation stayed `pending` with delivery `failed`. After the mailer calls `fetch` as a global, run `Product deploy` again and request a new link.

The first authentication pull request still needs the security review in [security](architecture/security.md#before-the-first-authentication-pull-request-merges) before it merges (ADR 0123).
