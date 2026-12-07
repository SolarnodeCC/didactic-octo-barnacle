---
title: "0131: Advisory Jankurai repository audit"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-07
related: [REQ-TEST-008, REQ-NFR-021]
---

# 0131: Advisory Jankurai repository audit

- Decision status: Accepted
- Date: 2026-12-04
- Builds on: [ADR 0033](0033-repository-hardening-guardrails.md)
- Changes: a new workflow `.github/workflows/jankurai.yml`, REQ-TEST-008, [CI gates](../test/ci-gates.md), and [operations](../operations.md).

## Context

Our own checks verify what we wrote rules for: configuration, KT documents, hardening, the toolchain, and traceability. The owner asked to add the Jankurai audit (`neverhuman/jankurai-audit`, MIT) to the delivery process as an outside view of repository quality. It is a static auditor that scores a repository from 0 to 100. Its findings cover files without an owner, changes without tests, drift from contracts, supply-chain setup, and recurring code smells. Each finding names a location and a fix.

The auditor is a Rust binary released for Linux x86-64 only. The GitHub Action `neverhuman/jankurai-action` installs a pinned release, verifies its checksum, its Sigstore signature, and its build attestation, and writes a JSON, Markdown, and SARIF report and a job summary. It needs no secrets and no write permissions, and it posts no pull request comments.

We do not know the current score of this repository yet.

## Options considered

1. **Blocking gate at the default floor of 85.** This could block every pull request on day one if the current score is lower, before anyone has looked at the findings.
2. **Advisory check.** It runs on every pull request and on `main`, shows the score and findings, and keeps the report as an artifact, but it never blocks a merge.
3. **No external audit.** We would keep only our own checks and miss findings outside their rules.

## Decision

Option 2. The workflow `Jankurai` (job `jankurai`) runs the Action in `mode: advisory` with `fail-under: "85"`. The step has `continue-on-error: true`, because the Action still exits non-zero on hard findings in advisory mode. A next step fails the job when the audit produced no report, so a broken install is never shown as green. The report is uploaded as the artifact `jankurai-report` for 14 days.

Pinning follows ADR 0033:

- the Action is pinned to commit `6cd9cbfdd503431ea33278a7444ff8f1772f3115`, the commit the Jankurai README tells users to pin;
- the auditor release is pinned by `release-tag: v1.7.1`. The installer of this Action commit verifies keyless Sigstore signatures and build attestations, which releases up to v1.7.1 carry. Releases v1.7.5 and v1.7.6 ship key-signed `.cosign.bundle` files instead, so the installer cannot download them (the first run failed with HTTP 404). We move to a newer release when Jankurai qualifies an Action that verifies the new format;
- `actions/upload-artifact` is pinned to the SHA of `v7.0.2`.

Dependabot proposes updates to both actions. The workflow has `contents: read` only, keeps no checkout credentials, and uses no secrets; its one `run:` step reads no event data or inputs, so `scripts/check-hardening.py` (REQ-NFR-021) applies unchanged.

`jankurai` is not a required status check of `main`, and the staging gate (ADR 0046) does not wait for it.

## Consequences

- Every pull request shows a Jankurai score and its findings in the job summary, and the full report as an artifact.
- Each run downloads a third-party binary from GitHub releases. The pinned release tag and the installer's signature and attestation checks limit that risk. A failed install fails the job, so a check that did not run is never shown as green.
- The audit runs only on Linux x86-64; locally, use `jankurai audit .` on that platform.
- To make the audit a gate, a later ADR records the accepted score as `agent/baselines/main.repo-score.json`, switches the job to `standard` or `ratchet` mode without `continue-on-error`, and adds `jankurai` to the required checks in [CI gates](../test/ci-gates.md) and the branch protection of `main`.
