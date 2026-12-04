#!/usr/bin/env bash
# Runs the CI lanes of ops/ci on this machine, the same commands as GitHub Actions (ADR 0132).
#
#   scripts/ci-local.sh            # every lane: config, then toolchain
#   scripts/ci-local.sh fast       # seconds: Python checks, lint, format
#   scripts/ci-local.sh config     # the `parse` status check
#   scripts/ci-local.sh toolchain  # the `toolchain` status check
#
# `pnpm check` runs it with no argument.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
bash "$root/scripts/ci-doctor.sh"

lanes=("$@")
if [ "${#lanes[@]}" -eq 0 ]; then
  lanes=(config toolchain)
fi
for lane in "${lanes[@]}"; do
  case "$lane" in
    fast | config | toolchain) bash "$root/ops/ci/$lane.sh" ;;
    *)
      echo "unknown lane: $lane (use fast, config, or toolchain)" >&2
      exit 2
      ;;
  esac
done
echo "ci-local: ${lanes[*]} passed"
