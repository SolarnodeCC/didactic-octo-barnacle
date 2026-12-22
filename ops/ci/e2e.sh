#!/usr/bin/env bash
# Lane `e2e`: the `e2e` status check of .github/workflows/ci.yml (docs/kt/test/ci-gates.md,
# ADR 0177). The dashboard's end-to-end tests in Chromium against the OpenNext build and the API
# Worker in one `wrangler dev`, with a seeded local D1 database and no Cloudflare account.
# shellcheck source=ops/ci/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

export WRANGLER_SEND_METRICS=false

step "Install dependencies"
pnpm install --frozen-lockfile

step "Build"
pnpm build

# `E2E_CHROMIUM` names a Chromium that is already installed; otherwise Playwright installs its own
# (in CI with the system libraries it needs).
step "Browser"
projects=()
if [ -n "${E2E_CHROMIUM:-}" ]; then
  # Only for a local run: the Firefox and WebKit smoke needs Playwright's own builds, so it is
  # left to CI (REQ-NFR-017 AC2).
  echo "using $E2E_CHROMIUM; the Firefox and WebKit smoke does not run"
  projects=(--project chromium)
elif [ -n "${CI:-}" ]; then
  pnpm --filter @roi/dashboard exec playwright install --with-deps chromium firefox webkit
else
  pnpm --filter @roi/dashboard exec playwright install chromium firefox webkit
fi

step "End-to-end tests"
pnpm --filter @roi/dashboard run test:e2e ${projects[@]+"${projects[@]}"}
finish
