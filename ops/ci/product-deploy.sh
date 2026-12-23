#!/usr/bin/env bash
# Deploy the data API and the dashboard to staging (ADR 0182). Called by
# `.github/workflows/product-deploy.yml` from `main` only. The workflow passes the
# staging secrets, the bootstrap address, and the Access settings through the environment.
# Cloudflare Access is the only sign-in there, so no mail secret is uploaded (ADR 0194).

set -euo pipefail

ROI_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROI_ROOT"

require_green_checks() {
  local check conclusion
  for check in parse toolchain e2e; do
    conclusion=$(gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/check-runs?check_name=$check&filter=latest" --jq '.check_runs | sort_by(.completed_at) | last | .conclusion')
    if [ "$conclusion" != "success" ]; then
      printf 'The check %s has no successful run for %s (found: %s)\n' "$check" "$GITHUB_SHA" "${conclusion:-none}" >&2
      exit 1
    fi
  done
}

require_bootstrap_and_erasure() {
  if [[ ! "${BOOTSTRAP_ADMIN_EMAIL:-}" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]; then
    printf 'Set STAGING_BOOTSTRAP_ADMIN_EMAIL in the secrets of the environment staging to the address that may claim the first admin account\n' >&2
    exit 1
  fi
  if [ "${#ERASURE_HASH_KEY}" -lt 32 ]; then
    printf 'Set ERASURE_HASH_KEY in the secrets of the environment staging\n' >&2
    exit 1
  fi
}

require_access() {
  if [[ ! "${ACCESS_TEAM_DOMAIN:-}" =~ ^[a-z0-9-]+\.cloudflareaccess\.com$ ]] || [ -z "${ACCESS_AUD:-}" ]; then
    printf 'Set STAGING_ACCESS_TEAM_DOMAIN (<team>.cloudflareaccess.com) and STAGING_ACCESS_AUD in the variables of the environment staging\n' >&2
    exit 1
  fi
}

write_api_secrets() {
  local secrets_file="$1"
  umask 077
  node -e 'const out = {}; for (const key of ["ERASURE_HASH_KEY"]) { if (process.env[key]) out[key] = process.env[key]; } process.stdout.write(JSON.stringify(out));' > "$secrets_file"
}

deploy() {
  # Not local: the EXIT trap runs after this function returns.
  secrets_file="${RUNNER_TEMP:-/tmp}/api-secrets.json"
  trap 'rm -f "$secrets_file"' EXIT
  # OpenNext re-invokes Wrangler through a shell, which splits a --message value on spaces.
  deploy_message="Deploy-${GITHUB_SHA::7}"

  corepack enable
  corepack prepare pnpm@10.18.2 --activate
  pnpm install --frozen-lockfile
  pnpm build

  write_api_secrets "$secrets_file"
  (
    cd apps/api
    pnpm exec wrangler deploy --env staging \
      --secrets-file "$secrets_file" \
      --var "AUTH_BOOTSTRAP_ADMIN_EMAIL:$BOOTSTRAP_ADMIN_EMAIL" \
      --var "ACCESS_TEAM_DOMAIN:$ACCESS_TEAM_DOMAIN" \
      --var "ACCESS_AUD:$ACCESS_AUD" \
      --message "$deploy_message"
  )
  rm -f "$secrets_file"

  (
    cd apps/dashboard
    pnpm exec wrangler deploy --env staging \
      --var "ACCESS_TEAM_DOMAIN:$ACCESS_TEAM_DOMAIN" \
      --var "ACCESS_AUD:$ACCESS_AUD" \
      --message "$deploy_message"
  )

  # Wrangler prints the email address of the token's owner as Author; keep it out of the log.
  pnpm --filter @roi/api exec wrangler deployments list --env staging | sed '/^Author:/d'
  pnpm --filter @roi/dashboard exec wrangler deployments list --env staging | sed '/^Author:/d'
}

require_green_checks
require_bootstrap_and_erasure
require_access
deploy
