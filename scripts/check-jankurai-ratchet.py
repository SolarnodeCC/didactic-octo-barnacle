"""Fail on a Jankurai regression against the accepted baseline (REQ-TEST-008, ADR 0133).

Run from the repository root:
    python3 scripts/check-jankurai-ratchet.py REPORT [BASELINE]

REPORT is the `repo-score.json` that the Jankurai Action wrote in `mode: ratchet` against
BASELINE (default `agent/baselines/main.repo-score.json`). The Action's own gate also fails
on every existing high or critical finding and on a score under 85, so the workflow lets
the Action step continue and this script decides. It fails only when the change makes the
repository worse than the baseline:

- the report is not a full ratchet audit against a baseline;
- the score dropped;
- a cap is new;
- the audit policy changed;
- a file has more hard findings of one rule than in the baseline.

The auditor's fingerprints include the line number, so a finding that only moved down
(a line added above it) counts as new in its own ratchet. This script compares hard
findings per rule, file, and problem instead, and reports a moved finding as moved.
Auditor v1.7.1 lists at most 50 findings per rule, so a new finding of a rule at that
limit can stay out of the report (ADR 0133).
"""

from __future__ import annotations

import collections
import json
import pathlib
import sys

FINGERPRINT_PREFIX = "sha256:"
DEFAULT_BASELINE = "agent/baselines/main.repo-score.json"

Key = tuple[str, str, str]


def load(path: pathlib.Path, what: str) -> dict:
    try:
        report = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"cannot read the {what} {path}: {error}") from error
    if not isinstance(report, dict) or not isinstance(report.get("findings"), list):
        raise ValueError(f"the {what} {path} is not a Jankurai report")
    return report


def strings(value: object) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise ValueError("the ratchet decision has an invalid list")
    return value


def key(finding: dict) -> Key:
    rule = finding.get("rule_id") or finding.get("check_id") or "?"
    return (str(rule), str(finding.get("path") or "?"), str(finding.get("problem") or ""))


def hard_counts(report: dict) -> collections.Counter[Key]:
    return collections.Counter(
        key(finding)
        for finding in report["findings"]
        if isinstance(finding, dict) and finding.get("hardness") == "hard"
    )


def describe(finding: dict) -> str:
    where = str(finding.get("path") or "?")
    if finding.get("line") is not None:
        where = f"{where}:{finding['line']}"
    rule = finding.get("rule_id") or finding.get("check_id") or "?"
    return f"{rule} {where}: {finding.get('problem', '')}".rstrip()


def ratchet_decision(report: dict) -> dict:
    scope = report.get("scope")
    if not isinstance(scope, dict) or scope.get("mode") != "full" or scope.get("paths") != []:
        raise ValueError("the audit report is not a full audit")
    decision = report.get("decision")
    ratchet = decision.get("ratchet") if isinstance(decision, dict) else None
    if not isinstance(ratchet, dict) or not isinstance(ratchet.get("passed"), bool):
        raise ValueError("the audit report has no ratchet decision; run it in `mode: ratchet`")
    # An advisory report carries a placeholder decision with all-zero fingerprints.
    baseline = ratchet.get("baseline_report_fingerprint")
    if (
        not isinstance(baseline, str)
        or not baseline.startswith(FINGERPRINT_PREFIX)
        or not baseline[len(FINGERPRINT_PREFIX) :].strip("0")
    ):
        raise ValueError("the audit did not compare against a baseline; run it in `mode: ratchet`")
    delta = ratchet.get("score_delta")
    if not isinstance(delta, int) or isinstance(delta, bool):
        raise ValueError("the ratchet decision has no score delta")
    strings(ratchet.get("new_caps"))
    if not all(item.startswith(FINGERPRINT_PREFIX) for item in strings(ratchet.get("new_hard_findings"))):
        raise ValueError("the ratchet decision has an invalid finding fingerprint")
    if not isinstance(ratchet.get("policy_changed"), bool):
        raise ValueError("the ratchet decision has no policy flag")
    return ratchet


def compare(report: dict, baseline: dict) -> tuple[list[str], list[str]]:
    """Returns (regressions, notes); the change regresses when the first list is not empty."""
    ratchet = ratchet_decision(report)
    reasons: list[str] = []
    notes: list[str] = []
    if ratchet["score_delta"] < 0:
        reasons.append(
            f"score dropped by {-ratchet['score_delta']} from the baseline {ratchet.get('baseline_score')}"
        )
    reasons.extend(f"new cap: {cap}" for cap in ratchet["new_caps"])
    if ratchet["policy_changed"]:
        reasons.append("the audit policy changed; update the baseline in the same pull request")

    before = hard_counts(baseline)
    after = hard_counts(report)
    grown = {item for item, count in after.items() if count > before.get(item, 0)}
    flagged = set(ratchet["new_hard_findings"])
    for finding in report["findings"]:
        if not isinstance(finding, dict) or finding.get("hardness") != "hard":
            continue
        item = key(finding)
        if item in grown:
            reasons.append(
                f"new hard finding: {describe(finding)} "
                f"({item[1]} has {after[item]} of these, the baseline {before.get(item, 0)})"
            )
            grown.discard(item)
        elif finding.get("fingerprint") in flagged:
            notes.append(f"moved, not new: {describe(finding)}")
    known = {f.get("fingerprint") for f in report["findings"] if isinstance(f, dict)}
    reasons.extend(f"new hard finding: {item}" for item in sorted(flagged - known))
    return reasons, notes


def main(argv: list[str]) -> int:
    if len(argv) not in (2, 3):
        print("usage: check-jankurai-ratchet.py REPORT [BASELINE]", file=sys.stderr)
        return 2
    try:
        report = load(pathlib.Path(argv[1]), "audit report")
        baseline = load(pathlib.Path(argv[2] if len(argv) == 3 else DEFAULT_BASELINE), "baseline")
        reasons, notes = compare(report, baseline)
    except ValueError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    for note in notes:
        print(f"note: {note}")
    if reasons:
        for reason in reasons:
            print(f"error: {reason}", file=sys.stderr)
        print(
            f"Fix the regression, or replace {DEFAULT_BASELINE} in this pull request with the "
            "repo-score.json of the run's jankurai-report artifact and say why "
            "(docs/kt/decisions/0133-jankurai-ratchet-gate.md).",
            file=sys.stderr,
        )
        return 1
    ratchet = report["decision"]["ratchet"]
    print(
        f"jankurai ratchet ok: score {report.get('score')} "
        f"(baseline {ratchet.get('baseline_score')}, delta {ratchet['score_delta']:+d})"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
