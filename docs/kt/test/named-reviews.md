---
title: Named reviews
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-04
related: [REQ-TEST-001, REQ-TEST-009]
---

# Named reviews

Requirements verified by a named review or a CI check script instead of a Vitest case (REQ-TEST-001). `scripts/check-traceability.py` reads this table.

| REQ-ID | Verification | Named by |
|---|---|---|
| REQ-NFR-001 | Code review, Bugbot, and GitHub secret scanning with push protection (outside CI); the owner confirmed on 2026-11-06 that secret scanning with push protection is enabled (ADR 0052) | Reviewer of each pull request; repository settings |
| REQ-NFR-004 | `scripts/check-kt.py` in `.github/workflows/config.yml` | CI Configuration workflow |
| REQ-TEST-001 | `scripts/check-traceability.py` in `.github/workflows/ci.yml`, with its own tests in `scripts/tests/` | CI workflow |
| REQ-TEST-008 | `.github/workflows/jankurai.yml`, its pinning checked by `scripts/check-hardening.py` (ADR 0131), and its regression decision by `scripts/tests/test_check_jankurai_ratchet.py` (ADR 0133) | CI Jankurai workflow; reviewer of each pull request |
| REQ-TEST-009 | `scripts/tests/test_ci_lanes.py` and `scripts/tests/test_check_hardening.py` in `pnpm check:scripts`, which the `toolchain` lane runs (ADR 0132) | CI workflow |
