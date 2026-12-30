#!/usr/bin/env python3
"""Check that a pull request that changes a golden set names its reviewer (REQ-TEST-005 AC3, AC4,
REQ-TEST-006 AC3, AC4, ADR 0188).

Run from the repository root: BASE_SHA=<commit> PR_BODY=<text> python3 scripts/check-golden-review.py

A golden-set entry, its rubric, or its threshold (REVIEWED below) changes only with a review by the
owner. The review is recorded in one of two places:

- in the pull request description, as a line of its own: `Golden-set review: @SolarnodeCC 2026-12-22`;
- in every changed entry, as a new `confirmedBy` and `confirmedOn` (ADR 0072, ADR 0143). A
  threshold or a rubric has no such fields and needs the line.

Only the owner writes either one; an agent drafts the change and leaves the review out. The export of
the review tool fills in `confirmedBy` from the confirmation the owner gave there (ADR 0211). The script
sees that a review is recorded, not who typed it. Without BASE_SHA there is nothing to compare.
"""

from __future__ import annotations

import datetime
import os
import pathlib
import re
import subprocess
import sys

import yaml

OWNER = "@SolarnodeCC"  # the same owner as in scripts/check-golden-sets.py
REVIEWED = re.compile(r"^agents/[^/]+/evals/(?:[^/]+/[^/]+\.yaml|[^/]+\.threshold\.json|[^/]+\.rubric\.md)$")
REVIEW_LINE = re.compile(
    rf"^\s*(?:[-*]\s+)?Golden-set review:\s*{re.escape(OWNER)}[\s,]+(\d{{4}}-\d{{2}}-\d{{2}})\s*$", re.M
)


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def is_date(text: str) -> bool:
    try:
        datetime.date.fromisoformat(text)
    except ValueError:
        return False
    return True


def confirmation(text: str) -> tuple[str, str] | None:
    entry = yaml.safe_load(text)
    if not isinstance(entry, dict) or entry.get("confirmedBy") != OWNER:
        return None
    on = str(entry.get("confirmedOn"))
    return (OWNER, on) if is_date(on) else None


def newly_confirmed(base: str, path: str) -> bool:
    """Whether a changed entry carries a confirmation that it did not carry before the change."""
    file = pathlib.Path(path)
    if not path.endswith(".yaml") or not file.is_file():
        return False
    now = confirmation(file.read_text(encoding="utf-8"))
    if now is None:
        return False
    known = git("ls-tree", "--name-only", base, "--", path).strip()
    return not known or confirmation(git("show", f"{base}:{path}")) != now


def main() -> int:
    base = os.environ.get("BASE_SHA", "")
    if not base:
        print("golden review: no BASE_SHA, nothing to compare")
        return 0
    start = git("merge-base", base, "HEAD").strip()
    changed = [path for path in git("diff", "--name-only", "--no-renames", start, "HEAD").splitlines() if REVIEWED.match(path)]
    if not changed:
        print("golden review ok: no golden set changed")
        return 0
    if any(is_date(date) for date in REVIEW_LINE.findall(os.environ.get("PR_BODY", ""))):
        print(f"golden review ok: {len(changed)} changed files, reviewed in the pull request")
        return 0
    missing = [path for path in changed if not newly_confirmed(start, path)]
    if not missing:
        print(f"golden review ok: {len(changed)} changed entries, each confirmed by the owner")
        return 0
    for path in missing:
        print(f"golden review error: {path} changed without a review by {OWNER}")
    print(
        f"The owner adds the line `Golden-set review: {OWNER} <YYYY-MM-DD>` to the pull request "
        "description, or `confirmedBy` and `confirmedOn` to each changed entry (ADR 0188)."
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
