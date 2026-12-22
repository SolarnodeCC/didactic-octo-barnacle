"""Tests for scripts/check-golden-review.py (REQ-TEST-005, REQ-TEST-006, ADR 0188)."""

from __future__ import annotations

import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "check-golden-review.py"
ENTRY = "agents/extraction/evals/triage/gs-triage-001.yaml"
OTHER = "agents/market/evals/competition/gs-competition-001.yaml"
THRESHOLD = "agents/extraction/evals/triage.threshold.json"
LINE = "Golden-set review: @SolarnodeCC 2026-12-22"


class GoldenReviewTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = pathlib.Path(directory.name)
        self.git("init", "-q")
        self.write(ENTRY, "id: gs-triage-001\nindustry: other\n")
        self.write(OTHER, 'id: x\nconfirmedBy: "@SolarnodeCC"\nconfirmedOn: 2026-11-28\n')
        self.write(THRESHOLD, '{"minimum": 0.85}\n')
        self.write("README.md", "text\n")
        self.base = self.commit()

    def git(self, *args: str) -> str:
        identity = ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"]
        return subprocess.run(
            ["git", *identity, *args], cwd=self.root, check=True, capture_output=True, text=True
        ).stdout.strip()

    def write(self, path: str, text: str) -> None:
        file = self.root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")

    def commit(self) -> str:
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "change")
        return self.git("rev-parse", "HEAD")

    def check(self, body: str = "", base: str | None = None) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, str(SCRIPT)],
            cwd=self.root,
            env={**os.environ, "BASE_SHA": self.base if base is None else base, "PR_BODY": body},
            capture_output=True,
            text=True,
            check=False,
        )

    def test_req_test_005_ac3_a_change_elsewhere_needs_no_review(self) -> None:
        self.write("README.md", "other\n")
        self.commit()
        self.assertEqual(self.check().returncode, 0)
        self.assertEqual(self.check(base="").returncode, 0)

    def test_req_test_006_ac3_a_changed_entry_without_a_review_fails(self) -> None:
        self.write(ENTRY, "id: gs-triage-001\nindustry: banking\n")
        self.commit()
        result = self.check("Relabels one entry.")
        self.assertEqual(result.returncode, 1)
        self.assertIn(f"{ENTRY} changed without a review by @SolarnodeCC", result.stdout)

    def test_req_test_005_ac3_a_deleted_entry_needs_a_review(self) -> None:
        (self.root / OTHER).unlink()
        self.commit()
        self.assertEqual(self.check().returncode, 1)
        self.assertEqual(self.check(LINE).returncode, 0)

    def test_req_test_006_ac3_the_owner_records_the_review_in_the_pull_request(self) -> None:
        self.write(ENTRY, "id: gs-triage-001\nindustry: banking\n")
        self.commit()
        self.assertEqual(self.check(f"Text\r\n\r\n- {LINE}\r\n").returncode, 0)
        for body in (
            "Golden-set review: @someone-else 2026-12-22",
            "Golden-set review: @SolarnodeCC",
            "Golden-set review: @SolarnodeCC 2026-13-40",
            f"The line `{LINE}` is missing.",
        ):
            self.assertEqual(self.check(body).returncode, 1, body)

    def test_req_test_005_ac3_a_new_confirmation_in_the_entry_counts(self) -> None:
        self.write(ENTRY, 'id: gs-triage-001\nconfirmedBy: "@SolarnodeCC"\nconfirmedOn: 2026-12-22\n')
        self.commit()
        self.assertEqual(self.check().returncode, 0)

    def test_req_test_005_ac3_an_old_confirmation_does_not_cover_a_new_label(self) -> None:
        self.write(OTHER, 'id: y\nconfirmedBy: "@SolarnodeCC"\nconfirmedOn: 2026-11-28\n')
        self.commit()
        self.assertEqual(self.check().returncode, 1)

    def test_req_test_005_ac4_a_changed_threshold_needs_the_line(self) -> None:
        self.write(THRESHOLD, '{"minimum": 0.5}\n')
        self.commit()
        self.assertEqual(self.check().returncode, 1)
        self.assertEqual(self.check(LINE).returncode, 0)


if __name__ == "__main__":
    unittest.main()
