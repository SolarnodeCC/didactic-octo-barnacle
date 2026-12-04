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

step "Unit tests"
pnpm -r run test:unit

step "Integration tests"
pnpm -r run test:integration

step "Coverage report (reported, not gated)"
pnpm -r run test:coverage

step "Check-script tests and traceability"
install_python_requirements
pnpm check:scripts
pnpm check:traceability
finish
