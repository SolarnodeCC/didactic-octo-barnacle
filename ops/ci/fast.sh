#!/usr/bin/env bash
# Lane `fast`: the checks that take seconds, for the pre-push hook (ops/git-hooks/pre-push).
# It is a subset of `config` and `toolchain`; CI still runs both in full.
# shellcheck source=ops/ci/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

run_python_checks

step "Lint"
pnpm lint

step "Format check"
pnpm format:check
finish
