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
CAST = "HLT-031-TYPESCRIPT-BAD-BEHAVIOR"
PROBLEM = "unchecked boundary cast or parse result crosses a trust boundary"


def fingerprint(n: int) -> str:
    return "sha256:" + f"{n:064x}"


def cast(path: str, line: int, n: int) -> dict:
    return {
        "rule_id": CAST,
        "path": path,
        "line": line,
        "problem": PROBLEM,
        "hardness": "hard",
        "severity": "high",
        "fingerprint": fingerprint(n),
    }


# The shape of auditor v1.7.1 reports, cut to the fields the script reads.
BASELINE = {"score": 50, "findings": [cast("apps/api/src/a.ts", 10, 1)]}
PASSING = {
    "score": 50,
    "scope": {"mode": "full", "paths": []},
    "findings": [cast("apps/api/src/a.ts", 10, 1)],
    "decision": {
        "status": "fail",
        "passed": False,
        "hard_findings": 1,
        "ratchet": {
            "passed": True,
            "baseline_score": 50,
            "score_delta": 0,
            "allowed_drop": 0,
            "baseline_report_fingerprint": fingerprint(99),
            "new_caps": [],
            "new_hard_findings": [],
            "policy_changed": False,
        },
    },
}


class JankuraiRatchetTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = pathlib.Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def run_on(self, report: object, baseline: object = BASELINE) -> subprocess.CompletedProcess[str]:
        paths = []
        for name, content in (("report.json", report), ("baseline.json", baseline)):
            path = self.dir / name
            path.write_text(content if isinstance(content, str) else json.dumps(content))
            paths.append(str(path))
        return subprocess.run(
            [sys.executable, str(SCRIPT), *paths], capture_output=True, text=True, timeout=60
        )

    def changed(self, findings: list | None = None, **ratchet: object) -> dict:
        report = copy.deepcopy(PASSING)
        report["decision"]["ratchet"].update(ratchet)
        if findings is not None:
            report["findings"] = findings
        return report

    def assert_fails_with(self, report: object, message: str) -> None:
        result = self.run_on(report)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn(message, result.stderr)

    def test_req_test_008_existing_findings_do_not_fail_the_gate(self) -> None:
        result = self.run_on(PASSING)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("jankurai ratchet ok: score 50 (baseline 50, delta +0)", result.stdout)

    def test_req_test_008_a_higher_score_and_a_fixed_finding_pass(self) -> None:
        report = self.changed(findings=[], score_delta=3)
        report["score"] = 53
        self.assertEqual(self.run_on(report).returncode, 0)

    def test_req_test_008_a_finding_that_only_moved_is_not_new(self) -> None:
        moved = cast("apps/api/src/a.ts", 11, 2)
        result = self.run_on(
            self.changed(findings=[moved], passed=False, new_hard_findings=[moved["fingerprint"]])
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("note: moved, not new: HLT-031-TYPESCRIPT-BAD-BEHAVIOR apps/api/src/a.ts:11", result.stdout)

    def test_req_test_008_fails_on_a_new_hard_finding_in_a_new_file(self) -> None:
        new = cast("apps/api/src/b.ts", 2, 3)
        self.assert_fails_with(
            self.changed(findings=[PASSING["findings"][0], new], new_hard_findings=[new["fingerprint"]]),
            "new hard finding: HLT-031-TYPESCRIPT-BAD-BEHAVIOR apps/api/src/b.ts:2",
        )

    def test_req_test_008_fails_on_one_more_hard_finding_in_a_file(self) -> None:
        findings = [cast("apps/api/src/a.ts", 11, 2), cast("apps/api/src/a.ts", 40, 3)]
        self.assert_fails_with(
            self.changed(findings=findings, passed=False, new_hard_findings=[fingerprint(2), fingerprint(3)]),
            "(apps/api/src/a.ts has 2 of these, the baseline 1)",
        )

    def test_req_test_008_fails_on_a_flagged_finding_missing_from_the_report(self) -> None:
        self.assert_fails_with(
            self.changed(passed=False, new_hard_findings=[fingerprint(7)]),
            f"new hard finding: {fingerprint(7)}",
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

    def test_req_test_008_fails_on_a_missing_or_broken_report_or_baseline(self) -> None:
        self.assert_fails_with("{not json", "cannot read the audit report")
        result = self.run_on(PASSING, baseline={"score": 50})
        self.assertEqual(result.returncode, 1)
        self.assertIn("is not a Jankurai report", result.stderr)
        result = subprocess.run(
            [sys.executable, str(SCRIPT), str(self.dir / "missing.json")],
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(result.returncode, 1)
        self.assertIn("cannot read the audit report", result.stderr)


if __name__ == "__main__":
    unittest.main()
