#!/usr/bin/env bash
# SessionStart hook: prepares a Claude Code cloud session (Node 24, ADR 0008, and dependencies).
# It does nothing on a local machine. Hook stdout enters Claude's context, so install output
# goes to stderr and stdout carries one status line. Safe to run more than once.
set -uo pipefail

[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0

fail() {
  echo "Session setup FAILED: $1. Fix this before you run the workspace checks."
  exit 0 # Exit 0, so that this line reaches Claude; the session starts either way.
}

cd "${CLAUDE_PROJECT_DIR:-$(dirname "${BASH_SOURCE[0]}")/../..}" || fail "no project directory"

# Use the Node 24 of the cloud image when it is there; ensure-node24.sh downloads one otherwise.
if [ -z "${ROI_NODE_DIR:-}" ] && [ -x /opt/node24/bin/node ]; then
  export ROI_NODE_DIR=/opt/node24
fi
# shellcheck source=scripts/ensure-node24.sh
. scripts/ensure-node24.sh >&2
case "$(node -v 2>/dev/null)" in
  v24.*) ;;
  *) fail "Node 24 is not available" ;;
esac

if [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  line="export PATH=\"$(dirname "$(command -v node)"):\$PATH\""
  grep -qxF "$line" "$CLAUDE_ENV_FILE" 2>/dev/null || echo "$line" >>"$CLAUDE_ENV_FILE"
fi

command -v pnpm >/dev/null || corepack enable >&2 || fail "pnpm is not available"
python3 -m pip install --disable-pip-version-check -q -r scripts/requirements.txt >&2 ||
  fail "pip install of scripts/requirements.txt"
pnpm install --frozen-lockfile >&2 || fail "pnpm install --frozen-lockfile"

echo "Session setup done: Node $(node -v), pnpm $(pnpm -v), dependencies installed."
