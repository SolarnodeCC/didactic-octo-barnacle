---
title: Owner review tool
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-REV-001, REQ-REV-005, REQ-REV-006, REQ-REV-012, REQ-NFR-021]
---

# Owner review tool

This document says how the owner review tool is set up, deployed, and run locally. [Operations](operations.md) covers the rest of staging.

The owner review tool (`apps/review`, ADR 0116, REQ-REV-001 to REQ-REV-005) is deployed to staging only, at `review.wispel.cc`, by `.github/workflows/review-deploy.yml` (by hand, from `main`, environment `staging`). It reads the staging D1 database and writes only its own tables (`output_review`, `agent_output_review`, `review_sample`, `golden_case`, and the calibration tables); it reads the cases and judgements that the pipeline writes (`review_case`, `output_judgement`). The migrations ship with the normal staging deploy, so run `Staging deploy` first, also before a new version of the tool that needs a new migration. Before the first deploy, the owner:

1. Creates a self-hosted Cloudflare Access application for `review.wispel.cc` with one policy that allows only the owner's email address.
2. Sets the variables `REVIEW_ACCESS_TEAM_DOMAIN` (for example `<team>.cloudflareaccess.com`) and `REVIEW_ACCESS_AUD` (the application's audience tag) in the GitHub environment `staging`. They are not secrets. The workflow stops when either is missing and passes both to the Worker as `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`; a Worker without them refuses every API request.
3. Removes any custom domain on `wispel.cc` itself from `roi-pipeline-staging`; the pipeline Worker has no public route (REQ-NFR-021), and the bare domain is reserved for the product (ADR 0026).
4. Gives the staging `CLOUDFLARE_API_TOKEN` the permission to edit Workers routes on the `wispel.cc` zone, so the deploy can attach the custom domain.

The tool opens on **Today**: at most `review.daily_cases` cases, picked by the pipeline each afternoon (ADR 0209, REQ-REV-014). Give one verdict per case; only then the page shows why the case was picked and what the live judge said. **Sample** is the daily sample of `review.daily_sample` publications (ADR 0124, REQ-REV-006); **Browse** is the full list; its filter **Agent output: Without a verdict** finds agent output to judge (REQ-REV-012). Press `?` for the keyboard shortcuts. The tool shows triage and extraction output only where processing is on (`PROCESSING_ENABLED`). Locally, `pnpm --filter @roi/review dev` builds the app, applies the migrations to the pipeline's local D1, and serves it on `wrangler dev` with a development bypass of the Access check that only the `local` environment allows; `pnpm --filter @roi/review seed:local` loads sample output (`apps/review/seed/local.sql`).

When you give the same error tag on the same step and prompt version for three publications within 14 days, the pipeline opens one GitHub issue with links to the examples (REQ-REV-015, ADR 0210). So choose a tag with every incorrect verdict: a verdict without one counts for no pattern.

When the triage decision and every candidate have a verdict, the section **Golden set** shows the labels that follow. Choose the industry, complete the words behind each signal, and confirm (REQ-REV-016, ADR 0211). Every Tuesday the workflow `Golden cases` puts at most five confirmed publications in one draft pull request; run it by hand for an earlier one. Mark that pull request ready, approve its eval run, and merge it. To drop a case, withdraw the confirmation and close the pull request.
