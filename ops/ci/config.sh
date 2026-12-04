#!/usr/bin/env bash
# Lane `config`: the `parse` status check of .github/workflows/config.yml (docs/kt/test/ci-gates.md).
# shellcheck source=ops/ci/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

step "Install the Python requirements"
install_python_requirements
run_python_checks

# The environment install must succeed twice in a row, so it stays idempotent.
step "Run the environment install twice"
python3 - <<'PY'
import json, pathlib, subprocess, sys
install = json.loads(pathlib.Path(".cursor/environment.json").read_text())["install"]
for n in (1, 2):
    result = subprocess.run(["bash", "-lc", install])
    print(f"install_run_{n}={result.returncode}")
    if result.returncode != 0:
        sys.exit(result.returncode)
PY
finish
