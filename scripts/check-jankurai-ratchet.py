"""Fail on a Jankurai regression against the accepted baseline (REQ-TEST-008, ADR 0133).

Run from the repository root:
    python3 scripts/check-jankurai-ratchet.py REPORT

REPORT is the `repo-score.json` that the Jankurai Action wrote in `mode: ratchet` with
`--baseline agent/baselines/main.repo-score.json`. The Action's own gate also fails on
every existing high or critical finding and on a score under 85, so the workflow lets the
Action step continue and this script decides. It fails only when the change makes the
repository worse than the baseline:

- the ratchet decision is missing, or the audit was not a full audit;
- the ratchet did not pass;
- the score dropped;
- a cap or a hard finding is new;
- the audit policy changed.
"""

from __future__ import annotations

import json
import pathlib
import sys

FINGERPRINT_PREFIX = "sha256:"


def load(path: pathlib.Path) -> dict:
    try:
        report = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"cannot read the audit report {path}: {error}") from error
    if not isinstance(report, dict):
        raise ValueError("the audit report is not a JSON object")
    return report


def strings(value: object) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise ValueError("the ratchet decision has an invalid list")
    return value


def describe(fingerprint: str, findings: list) -> str:
    for finding in findings:
        if isinstance(finding, dict) and finding.get("fingerprint") == fingerprint:
            where = finding.get("path", "?")
            if finding.get("line") is not None:
                where = f"{where}:{finding['line']}"
            return f"{finding.get('rule_id', '?')} {where}: {finding.get('problem', '')}".rstrip()
    return fingerprint


def regressions(report: dict) -> list[str]:
    """Returns the reasons the change regresses; empty when it does not."""
    scope = report.get("scope")
    if not isinstance(scope, dict) or scope.get("mode") != "full" or scope.get("paths") != []:
        raise ValueError("the audit report is not a full audit")
    decision = report.get("decision")
    ratchet = decision.get("ratchet") if isinstance(decision, dict) else None
    if not isinstance(ratchet, dict) or not isinstance(ratchet.get("passed"), bool):
        raise ValueError("the audit report has no ratchet decision; run it in `mode: ratchet`")
    # An advisory report carries a placeholder decision with all-zero fingerprints.
    baseline = ratchet.get("baseline_report_fingerprint")
    if not isinstance(baseline, str) or not baseline.startswith(FINGERPRINT_PREFIX) or not baseline[
        len(FINGERPRINT_PREFIX) :
    ].strip("0"):
        raise ValueError("the audit did not compare against a baseline; run it in `mode: ratchet`")
    delta = ratchet.get("score_delta")
    if not isinstance(delta, int) or isinstance(delta, bool):
        raise ValueError("the ratchet decision has no score delta")
    new_caps = strings(ratchet.get("new_caps"))
    new_hard = strings(ratchet.get("new_hard_findings"))
    if not all(item.startswith(FINGERPRINT_PREFIX) for item in new_hard):
        raise ValueError("the ratchet decision has an invalid finding fingerprint")
    if not isinstance(ratchet.get("policy_changed"), bool):
        raise ValueError("the ratchet decision has no policy flag")

    findings = report.get("findings") if isinstance(report.get("findings"), list) else []
    reasons: list[str] = []
    if delta < 0:
        reasons.append(f"score dropped by {-delta} from the baseline {ratchet.get('baseline_score')}")
    reasons.extend(f"new cap: {cap}" for cap in new_caps)
    reasons.extend(f"new hard finding: {describe(item, findings)}" for item in new_hard)
    if ratchet["policy_changed"]:
        reasons.append("the audit policy changed; update the baseline in the same pull request")
    if not ratchet["passed"] and not reasons:
        reasons.append("the ratchet did not pass")
    return reasons


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: check-jankurai-ratchet.py REPORT", file=sys.stderr)
        return 2
    try:
        report = load(pathlib.Path(argv[1]))
        reasons = regressions(report)
    except ValueError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    if reasons:
        for reason in reasons:
            print(f"error: {reason}", file=sys.stderr)
        print(
            "Fix the regression, or update agent/baselines/main.repo-score.json in this "
            "pull request and say why (docs/kt/decisions/0133-jankurai-ratchet-gate.md).",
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
