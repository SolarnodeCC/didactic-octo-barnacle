#!/usr/bin/env bash
# Lists every tool the CI lanes in ops/ci depend on and whether this machine has it (ADR 0132).
# Exits non-zero when one is missing or has the wrong version.
set -uo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROI_NODE_MAJOR="$(sed -n 's/^ROI_NODE_MAJOR=//p' "$root/ops/ci/lib.sh")"
ROI_PNPM_VERSION="$(sed -n 's/^ROI_PNPM_VERSION=//p' "$root/ops/ci/lib.sh")"
missing=0

report() {
  local status="$1" tool="$2" detail="$3"
  printf '%-4s %-10s %s\n' "$status" "$tool" "$detail"
  if [ "$status" != "ok" ]; then
    missing=1
  fi
}

for tool in git bash python3 node corepack pnpm; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    report "miss" "$tool" "not on PATH"
  fi
done

if command -v node >/dev/null 2>&1; then
  major="$(node -p "process.versions.node.split('.')[0]")"
  if [ "$major" = "$ROI_NODE_MAJOR" ]; then
    report "ok" "node" "$(node --version)"
  else
    report "bad" "node" "$(node --version); Node $ROI_NODE_MAJOR is required (ADR 0008, scripts/ensure-node24.sh)"
  fi
fi

if command -v pnpm >/dev/null 2>&1; then
  version="$(pnpm --version 2>/dev/null)"
  if [ "$version" = "$ROI_PNPM_VERSION" ]; then
    report "ok" "pnpm" "$version"
  else
    report "bad" "pnpm" "${version:-unknown}; run: corepack prepare pnpm@$ROI_PNPM_VERSION --activate"
  fi
fi

if command -v python3 >/dev/null 2>&1; then
  report "ok" "python3" "$(python3 --version 2>&1)"
  if python3 -c "import yaml" >/dev/null 2>&1; then
    report "ok" "pyyaml" "importable"
  else
    report "miss" "pyyaml" "run: python3 -m pip install -r scripts/requirements.txt"
  fi
fi

if command -v git >/dev/null 2>&1; then
  report "ok" "git" "$(git --version)"
fi

if [ "$missing" -ne 0 ]; then
  echo "ci-doctor: install or fix the tools above, then rerun scripts/ci-local.sh" >&2
fi
exit "$missing"
