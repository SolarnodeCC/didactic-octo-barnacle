---
title: Staging product deploy
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-22
related: [REQ-NFR-007, REQ-NFR-017, REQ-NFR-022, REQ-ACC-001]
---

# Staging product deploy

The dashboard and the data API are deployed to staging at `staging.wispel.cc` by `.github/workflows/product-deploy.yml`, which runs `ops/ci/product-deploy.sh` (by hand, from `main`, environment `staging`, [ADR 0182](decisions/0182-staging-product-site.md)). Cloudflare Access is the only sign-in, as on `review.wispel.cc`, and only the owner is allowed in ([ADR 0194](decisions/0194-staging-signs-in-with-cloudflare-access.md)). Staging sends no account mail. The API Worker has no public route. The dashboard forwards `/api/` and `/auth/` to it. Preview and production hostnames stay open (OQ-035). The Wrangler version message is `Deploy-<sha>`, with no spaces: the dashboard deploy goes through OpenNext, which re-invokes Wrangler in a shell and would split a longer message into extra arguments.

Run `Staging deploy` first, so the staging database has the current migrations. Then run `Product deploy`.

Before the first deploy, the owner:

1. Creates a self-hosted Cloudflare Access application for `staging.wispel.cc` with one policy that allows only the owner's email address, using the same identity provider as `review.wispel.cc`.
2. Sets the variables `STAGING_ACCESS_TEAM_DOMAIN` (for example `<team>.cloudflareaccess.com`) and `STAGING_ACCESS_AUD` (the application's audience tag) in the GitHub environment `staging`. They are not secrets. `Product deploy` stops when either is missing and passes both to the dashboard and the API as `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`. Without them the dashboard refuses every request and the API signs nobody in.
3. Sets the GitHub environment secret `STAGING_BOOTSTRAP_ADMIN_EMAIL` to the same address as in the Access policy, in lowercase. It is a secret, because GitHub prints variables in the log. It may claim the first admin account. The workflow stops when it is missing. The address is not stored in the repository.
4. Creates an Access service token, adds a Service Auth policy for it on the application, and stores the client ID and secret as GitHub environment secrets `STAGING_ACCESS_CLIENT_ID` and `STAGING_ACCESS_CLIENT_SECRET`. `Staging deploy` uploads them to the pipeline Worker as `ACCESS_CLIENT_ID` and `ACCESS_CLIENT_SECRET` so the availability probe can pass Access (ADR 0186, ADR 0193). Between step 1 and that deploy the probe records nothing and raises `availability-unmeasured` (ADR 0199).
5. Gives the staging `CLOUDFLARE_API_TOKEN` the permission to edit Workers routes on the `wispel.cc` zone, so the deploy can attach `staging.wispel.cc`.
6. Confirms that `ERASURE_HASH_KEY` is set in the secrets of the environment `staging`. `Product deploy` uploads it to the API Worker so an admin can erase an author (ADR 0186).

After the deploy, the owner opens `https://staging.wispel.cc` and signs in through Access. On the first visit, while the organization has no user, the owner enters a name and accepts the terms, which creates the admin account. Later visits open Home directly. "Sign out" also ends the Access session.

Opportunities come from the daily candidate runs ([ADR 0196](decisions/0196-daily-candidate-runs-in-staging.md)). They start after the 11:00 UTC admission, at most 20 a day, and only once `SEARCH_PROVIDER_API_KEY` is set in the GitHub environment `staging` and `Staging deploy` has uploaded it. An admin can rerun a candidate. The API binds the Workflow of the pipeline Worker, so `Product deploy` fails until `Staging deploy` has created it.

`Product deploy` first succeeded on 2026-12-21 from `4798324`. An anonymous `GET /api/v1/opportunities` then answered 401. The first admin invitation was requested the same day. The Worker then called Resend with `fetch` detached from the global scope, so the send failed with an illegal invocation and the invitation stayed `pending` with delivery `failed`. Staging no longer sends that mail (ADR 0194): the first Access sign-in of the bootstrap address uses the pending invitation, or creates a new one after it expires.

The first authentication pull request still needs the security review in [security](architecture/security.md#before-the-first-authentication-pull-request-merges) before it merges (ADR 0123).

## Rollout of search by meaning on opportunity vectors

The rollout of ADR 0198 needs this order, once:

1. The owner runs `Staging bootstrap` with `apply`, from `main` after the merge. It creates the metadata index `has_opportunity`. The automated staging pipeline stops on drift until it exists.
2. `Staging deploy` applies migration 0040 and deploys the pipeline Worker. Its recovery cron marks the vectors at the next half hour.
3. `Product deploy` deploys the search that uses the mark.
