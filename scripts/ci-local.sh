#!/usr/bin/env bash
# Runs the CI lanes of ops/ci on this machine, the same commands as GitHub Actions (ADR 0132).
#
#   scripts/ci-local.sh            # every lane: config, toolchain, then e2e
#   scripts/ci-local.sh fast       # seconds: Python checks, lint, format
#   scripts/ci-local.sh config     # the `parse` status check
#   scripts/ci-local.sh toolchain  # the `toolchain` status check
#   scripts/ci-local.sh e2e        # the `e2e` status check (E2E_CHROMIUM: a Chromium to use)
#
# `pnpm check` runs it with no argument.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
bash "$root/scripts/ci-doctor.sh"

lanes=("$@")
if [ "${#lanes[@]}" -eq 0 ]; then
  lanes=(config toolchain e2e)
fi
for lane in "${lanes[@]}"; do
  case "$lane" in
    fast | config | toolchain | e2e) bash "$root/ops/ci/$lane.sh" ;;
    *)
      echo "unknown lane: $lane (use fast, config, toolchain, or e2e)" >&2
      exit 2
      ;;
  esac
done
echo "ci-local: ${lanes[*]} passed"
