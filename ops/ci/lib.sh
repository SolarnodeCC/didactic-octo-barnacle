#!/usr/bin/env bash
# Shared helpers and tool versions of the CI lanes (ADR 0132). Sourced by ops/ci/*.sh, never run.
# The lanes run the same commands in GitHub Actions and on a developer machine
# (scripts/ci-local.sh), so a green local run predicts a green CI run.

set -euo pipefail

ROI_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Node 24 (ADR 0008) and the pnpm version pinned in package.json `packageManager`.
ROI_NODE_MAJOR=24
ROI_PNPM_VERSION=10.18.2
export ROI_ROOT ROI_NODE_MAJOR ROI_PNPM_VERSION

cd "$ROI_ROOT"

ROI_GROUP_OPEN=0

# Opens a collapsible group in the GitHub Actions log, or prints a header locally.
step() {
  if [ -n "${GITHUB_ACTIONS:-}" ]; then
    finish
    echo "::group::$*"
    ROI_GROUP_OPEN=1
  else
    printf '\n==> %s\n' "$*"
  fi
}

# Closes the open log group; call it at the end of a lane.
finish() {
  if [ "$ROI_GROUP_OPEN" = 1 ]; then
    echo "::endgroup::"
    ROI_GROUP_OPEN=0
  fi
}

install_python_requirements() {
  python3 -m pip install --disable-pip-version-check -q -r scripts/requirements.txt
}

# The Python checks of the `parse` status check; they read files and need no network.
run_python_checks() {
  step "Parse JSON, YAML, and rule frontmatter"
  python3 scripts/check-config.py
  step "Check KT documents"
  python3 scripts/check-kt.py
  step "Check golden sets"
  python3 scripts/check-golden-sets.py
  step "Check repository hardening"
  python3 scripts/check-hardening.py
}
