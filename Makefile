# One command per task; each target calls the same scripts as CI (ADR 0132).
.PHONY: setup check check-fast test

# Installs Node 24, pnpm, the Python requirements, and the workspace:
# the `install` command of .cursor/environment.json.
setup:
	python3 -c "import json; print(json.load(open('.cursor/environment.json'))['install'])" | bash

# Every CI lane: the `parse` and `toolchain` status checks.
check:
	bash scripts/ci-local.sh

# Seconds: the Python checks, lint, and format.
check-fast:
	bash scripts/ci-local.sh fast

# Unit and integration tests of every package.
test:
	pnpm -r run test:unit
	pnpm -r run test:integration
