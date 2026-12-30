#!/usr/bin/env bash
# Weekly draft pull request with the golden cases the owner confirmed in the review tool
# (REQ-REV-016, ADR 0211). Called by `.github/workflows/golden-cases.yml` from `main` only, in
# separate steps, so each step gets only the credentials it needs:
#   prepare        installs and builds, without credentials
#   export <body>  reads the staging database and writes the new entries (Cloudflare token)
#   publish <body> opens the draft pull request (GH_TOKEN of the environment staging)
#   alert          opens or updates the issue when a step failed
# One pull request is open at a time: while there is one, export writes nothing.

set -euo pipefail

ROI_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROI_ROOT"

BRANCH_PREFIX="automation/golden-cases-"
EVALS="agents/extraction/evals"

prepare() {
  corepack enable
  corepack prepare pnpm@10.18.2 --activate
  pnpm install --frozen-lockfile
  pnpm build
}

export_cases() {
  local open
  open=$(gh pr list --repo "$GITHUB_REPOSITORY" --state open --limit 200 --json headRefName \
    --jq "[.[] | select(.headRefName | startswith(\"$BRANCH_PREFIX\"))] | length")
  if [ "$open" != 0 ]; then
    echo "A golden-case pull request is still open; nothing exported."
    return
  fi
  (cd apps/review && node dist/cli/golden-export-cli.js --root "$ROI_ROOT" --body "$1")
  local files
  files=$(git ls-files --others --exclude-standard -- "$EVALS")
  if [ -n "$files" ]; then
    # The entries hold no spaces in their paths.
    # shellcheck disable=SC2086
    pnpm exec prettier --write $files
    python3 -m pip install --disable-pip-version-check -q -r scripts/requirements.txt
    python3 scripts/check-golden-sets.py
  fi
}

publish() {
  if [ -z "$(git ls-files --others --exclude-standard -- "$EVALS")" ]; then
    echo "No new golden case, no pull request."
    return
  fi
  if [ -z "${GH_TOKEN:-}" ]; then
    echo "The pull request credential of the environment staging is missing (operations)" >&2
    exit 1
  fi
  local branch="$BRANCH_PREFIX$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
  git config user.name "github-actions[bot]"
  git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
  git checkout -b "$branch"
  # Only new entries, never anything else the build left in the tree.
  git add -- "$EVALS"
  git commit -m "Add confirmed golden cases (REQ-REV-016)"
  gh auth setup-git
  git push "https://github.com/$GITHUB_REPOSITORY.git" "$branch"
  gh pr create --repo "$GITHUB_REPOSITORY" --draft --base main --head "$branch" \
    --title "Add confirmed golden cases" --body-file "$1"
}

alert() {
  local title="Golden cases export failed" number body
  number=$(gh issue list --repo "$GITHUB_REPOSITORY" --label alert --state open --search "$title in:title" --json number --jq '.[0].number // empty')
  body="The weekly export of golden cases failed: $RUN_URL"
  if [ -n "$number" ]; then
    gh issue comment "$number" --repo "$GITHUB_REPOSITORY" --body "$body"
  else
    gh issue create --repo "$GITHUB_REPOSITORY" --label alert --title "$title" --body "$body"
  fi
}

case "${1:-}" in
  prepare) prepare ;;
  export) export_cases "$2" ;;
  publish) publish "$2" ;;
  alert) alert ;;
  *)
    echo "Usage: bash ops/ci/golden-cases.sh prepare | export <body file> | publish <body file> | alert" >&2
    exit 2
    ;;
esac
