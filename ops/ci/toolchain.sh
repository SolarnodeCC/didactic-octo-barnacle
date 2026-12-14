#!/usr/bin/env bash
# Lane `toolchain`: the status check of .github/workflows/ci.yml (docs/kt/test/ci-gates.md).
# shellcheck source=ops/ci/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

step "Install dependencies"
pnpm install --frozen-lockfile

step "Audit dependencies"
pnpm audit:ci

step "Lint"
pnpm lint

step "Format check"
pnpm format:check

# One build: the root `typecheck` and `test:*` scripts rebuild @roi/models for local use,
# which this lane does not need after this step.
step "Build"
pnpm build

step "Typecheck"
pnpm -r run typecheck
pnpm exec tsc -p test-support

# Before the tests: an integration test of apps/review runs scripts/check-golden-sets.py on a
# golden-set draft (REQ-REV-011), which needs PyYAML.
step "Python requirements"
install_python_requirements

step "Unit tests"
pnpm -r run test:unit

step "Integration tests"
pnpm -r run test:integration

step "Coverage report (reported, not gated)"
pnpm -r run test:coverage

step "Check-script tests and traceability"
pnpm check:scripts
pnpm check:traceability
finish
