---
title: Named reviews
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-30
related: [REQ-TEST-001, REQ-TEST-009]
---

# Named reviews

Requirements verified by a named review or a CI check script instead of, or in addition to, a Vitest case (REQ-TEST-001). `scripts/check-traceability.py` reads this table.

| REQ-ID | Verification | Named by |
|---|---|---|
| REQ-NFR-001 | Code review, Bugbot, and GitHub secret scanning with push protection (outside CI); the owner confirmed on 2026-11-06 that secret scanning with push protection is enabled (ADR 0052) | Reviewer of each pull request; repository settings |
| REQ-NFR-004 | `scripts/check-kt.py` in `.github/workflows/config.yml` | CI Configuration workflow |
| REQ-TEST-001 | `scripts/check-traceability.py` in `.github/workflows/ci.yml`, with its own tests in `scripts/tests/` | CI workflow |
| REQ-TEST-008 | `.github/workflows/jankurai.yml`, its pinning checked by `scripts/check-hardening.py` (ADR 0131), and its regression decision by `scripts/tests/test_check_jankurai_ratchet.py` (ADR 0133) | CI Jankurai workflow; reviewer of each pull request |
| REQ-TEST-009 | `scripts/tests/test_ci_lanes.py` and `scripts/tests/test_check_hardening.py` in `pnpm check:scripts`, which the `toolchain` lane runs (ADR 0132) | CI workflow |
| REQ-NFR-019 | AC5: the owner checked on 2026-12-22 that `ALERT_GITHUB_TOKEN` is a fine-grained token for this repository only, with Issues: read and write and no other chosen permission (ADR 0190) | Owner, `@SolarnodeCC` |
| REQ-ACC-008 | AC4: the owner approved the text of the privacy page, version `privacy-4`, on 2026-12-30 (ADR 0209 added one retention period), after approving `privacy-3` on 2026-12-22 (ADR 0190) | Owner, `@SolarnodeCC` |
| REQ-NFR-016 | AC1: the owner accepted the lawful basis on 2026-12-22 (ADR 0191); the public notice was approved with question 5 of the legal review brief on 2026-11-06 | Owner, `@SolarnodeCC` |
| REQ-REV-005 | AC1: the Cloudflare Access application of `review.wispel.cc`, read through the Cloudflare API on 2026-12-24, has one policy, which allows one email address, the owner's, with no other rule. The same day a request without a login was redirected to Access for `/`, an API path, and an asset path | Claude read the settings; the owner confirms them by merging the pull request |
