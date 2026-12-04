"""Tests for scripts/check-jankurai-ratchet.py (REQ-TEST-008, ADR 0133)."""

from __future__ import annotations

import copy
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
SCRIPT = REPO / "scripts" / "check-jankurai-ratchet.py"
BASELINE = "sha256:" + "ab" * 32
NEW = "sha256:" + "cd" * 32

# The shape of a `mode: ratchet` report of auditor v1.7.1, cut to the fields the script reads.
PASSING = {
    "score": 50,
    "scope": {"mode": "full", "paths": []},
    "findings": [
        {
            "rule_id": "HLT-031-TYPESCRIPT-BAD-BEHAVIOR",
            "path": "apps/pipeline/src/probe.ts",
            "line": 2,
            "problem": "unchecked boundary cast",
            "fingerprint": NEW,
        }
    ],
    "decision": {
        "status": "fail",
        "passed": False,
        "hard_findings": 92,
        "ratchet": {
            "passed": True,
            "baseline_score": 50,
            "score_delta": 0,
            "allowed_drop": 0,
            "baseline_report_fingerprint": BASELINE,
            "new_caps": [],
            "new_hard_findings": [],
            "policy_changed": False,
        },
    },
}


class JankuraiRatchetTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.report = pathlib.Path(self._tmp.name) / "repo-score.json"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def run_on(self, report: object) -> subprocess.CompletedProcess[str]:
        self.report.write_text(json.dumps(report) if not isinstance(report, str) else report)
        return subprocess.run(
            [sys.executable, str(SCRIPT), str(self.report)],
            capture_output=True,
            text=True,
            timeout=60,
        )

    def changed(self, **ratchet: object) -> dict:
        report = copy.deepcopy(PASSING)
        report["decision"]["ratchet"].update(ratchet)
        return report

    def assert_fails_with(self, report: object, message: str) -> None:
        result = self.run_on(report)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn(message, result.stderr)

    def test_req_test_008_existing_findings_do_not_fail_the_gate(self) -> None:
        result = self.run_on(PASSING)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("jankurai ratchet ok: score 50 (baseline 50, delta +0)", result.stdout)

    def test_req_test_008_a_higher_score_passes(self) -> None:
        report = self.changed(score_delta=3)
        report["score"] = 53
        self.assertEqual(self.run_on(report).returncode, 0)

    def test_req_test_008_fails_on_a_new_hard_finding_and_names_it(self) -> None:
        self.assert_fails_with(
            self.changed(passed=False, new_hard_findings=[NEW]),
            "new hard finding: HLT-031-TYPESCRIPT-BAD-BEHAVIOR apps/pipeline/src/probe.ts:2",
        )

    def test_req_test_008_fails_on_a_new_cap(self) -> None:
        self.assert_fails_with(
            self.changed(passed=False, new_caps=["typescript-bad-behavior"]),
            "new cap: typescript-bad-behavior",
        )

    def test_req_test_008_fails_on_a_lower_score(self) -> None:
        self.assert_fails_with(
            self.changed(passed=False, score_delta=-2), "score dropped by 2 from the baseline 50"
        )

    def test_req_test_008_fails_when_the_policy_changed(self) -> None:
        self.assert_fails_with(self.changed(policy_changed=True), "the audit policy changed")

    def test_req_test_008_fails_when_the_ratchet_did_not_pass_for_another_reason(self) -> None:
        self.assert_fails_with(self.changed(passed=False), "the ratchet did not pass")

    def test_req_test_008_fails_on_an_advisory_report(self) -> None:
        self.assert_fails_with(
            self.changed(baseline_report_fingerprint="sha256:" + "0" * 64),
            "did not compare against a baseline",
        )

    def test_req_test_008_fails_without_a_ratchet_decision(self) -> None:
        report = copy.deepcopy(PASSING)
        del report["decision"]["ratchet"]
        self.assert_fails_with(report, "has no ratchet decision")

    def test_req_test_008_fails_on_a_partial_audit(self) -> None:
        report = copy.deepcopy(PASSING)
        report["scope"] = {"mode": "diff", "paths": ["README.md"]}
        self.assert_fails_with(report, "is not a full audit")

    def test_req_test_008_fails_on_a_missing_or_broken_report(self) -> None:
        self.assert_fails_with("{not json", "cannot read the audit report")
        result = subprocess.run(
            [sys.executable, str(SCRIPT), str(self.report) + ".missing"],
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(result.returncode, 1)
        self.assertIn("cannot read the audit report", result.stderr)


if __name__ == "__main__":
    unittest.main()
