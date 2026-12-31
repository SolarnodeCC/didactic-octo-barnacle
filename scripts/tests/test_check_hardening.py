"""Tests for scripts/check-hardening.py (REQ-NFR-021)."""

from __future__ import annotations

import json
import re
import unittest

from support import ScriptTestCase

CI = ".github/workflows/ci.yml"
STAGING = ".github/workflows/staging-deploy.yml"
EVALS = ".github/workflows/evals.yml"


class HardeningTest(ScriptTestCase):
    SCRIPT = "check-hardening.py"
    PATHS = (
        ".github",
        "infrastructure/cloudflare/wrangler.toml",
        "apps/review/wrangler.toml",
        "apps/api/wrangler.toml",
        "apps/api/src/worker.ts",
        "apps/dashboard/wrangler.toml",
        "package.json",
        "pnpm-workspace.yaml",
        "ops/ci",
        "packages/models/src/prices.ts",
    )

    def test_req_nfr_021_passes_on_the_repository(self) -> None:
        result = self.assert_passes()
        self.assertIn("hardening ok", result.stdout)

    def test_req_nfr_021_fails_on_an_action_pinned_to_a_tag(self) -> None:
        text = self.read(CI)
        start = text.index("actions/checkout@") + len("actions/checkout@")
        self.write(CI, text[:start] + "v4 # tag" + text[text.index("\n", start) :])
        self.assert_fails_with("pin `actions/checkout@v4` to a full commit SHA")

    def test_req_nfr_021_fails_when_checkout_keeps_credentials(self) -> None:
        self.replace(CI, "persist-credentials: false", "persist-credentials: true")
        self.assert_fails_with("actions/checkout needs `persist-credentials: false`")

    def test_req_nfr_021_fails_without_top_level_permissions(self) -> None:
        self.replace(CI, "permissions:\n  contents: read\n", "")
        self.assert_fails_with("ci.yml: set `permissions` at the top level")

    def test_req_nfr_021_fails_on_pull_request_target(self) -> None:
        self.replace(CI, "  pull_request:\n", "  pull_request_target:\n")
        self.assert_fails_with("ci.yml: pull_request_target is not allowed")

    def test_req_nfr_021_fails_on_a_secret_in_a_pull_request_workflow(self) -> None:
        lane = "run: bash ops/ci/toolchain.sh"
        self.replace(CI, lane, lane + " ${{ secrets.TOKEN }}")
        self.assert_fails_with("a workflow that runs on pull_request must not use secrets")

    def test_req_nfr_021_fails_on_event_data_in_a_run_script(self) -> None:
        self.replace(
            CI, "run: bash ops/ci/toolchain.sh", 'run: echo "${{ github.event.pull_request.title }}"'
        )
        self.assert_fails_with("pass event data or inputs through `env`, not into `run`")

    def test_req_nfr_021_fails_on_a_call_to_a_workflow_that_uses_an_environment(self) -> None:
        self.write(
            ".github/workflows/caller.yml",
            "name: Caller\non:\n  workflow_dispatch:\npermissions:\n  contents: read\n"
            "jobs:\n  deploy:\n    uses: ./.github/workflows/staging-deploy.yml\n",
        )
        self.assert_fails_with(
            "caller.yml: job deploy calls staging-deploy.yml, which uses an environment"
        )

    def test_req_nfr_021_fails_on_an_environment_job_without_a_main_guard(self) -> None:
        self.replace(
            ".github/workflows/staging-measure.yml", "    if: github.ref == 'refs/heads/main'\n", ""
        )
        self.assert_fails_with(
            "staging-measure.yml: job measure uses an environment; add `if: github.ref =="
        )

    def test_req_nfr_021_fails_on_a_secret_in_the_job_env_of_an_environment_job(self) -> None:
        self.replace(
            ".github/workflows/staging-measure.yml",
            "    steps:\n",
            "    env:\n      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n    steps:\n",
        )
        self.assert_fails_with("job measure uses an environment; move secrets from the job `env`")

    def test_req_test_004_fails_when_the_eval_job_drops_its_same_repository_guard(self) -> None:
        self.replace(
            EVALS,
            " && github.event.pull_request.head.repo.full_name == github.repository\n    runs-on",
            "\n    runs-on",
        )
        self.assert_fails_with(
            "evals.yml: job evals uses an environment; add `if: github.event.pull_request"
        )

    def test_req_test_004_fails_when_the_eval_job_reads_secrets_outside_its_environment(
        self,
    ) -> None:
        self.replace(EVALS, "    environment: evals\n", "")
        self.assert_fails_with("evals.yml: job evals reads secrets or an environment")

    def test_req_test_004_fails_when_the_plan_job_reads_a_secret(self) -> None:
        self.replace(
            EVALS,
            "          GH_TOKEN: ${{ github.token }}\n        run: bash ops/ci/evals.sh plan \"$BASE_SHA\" eval-plan.json",
            "          GH_TOKEN: ${{ github.token }}\n          TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n        run: bash ops/ci/evals.sh plan \"$BASE_SHA\" eval-plan.json",
        )
        self.assert_fails_with("evals.yml: job plan reads secrets or an environment")

    def test_req_nfr_021_fails_when_dependabot_drops_an_ecosystem(self) -> None:
        self.replace(".github/dependabot.yml", "package-ecosystem: npm", "package-ecosystem: cargo")
        self.assert_fails_with("dependabot.yml: add the `npm` ecosystem")

    def test_req_nfr_021_fails_without_a_default_code_owner(self) -> None:
        lines = self.read(".github/CODEOWNERS").splitlines()
        self.write(".github/CODEOWNERS", "\n".join(l for l in lines if not l.startswith("*")) + "\n")
        self.assert_fails_with("CODEOWNERS: add a default owner line")

    def test_req_nfr_021_fails_when_wrangler_turns_on_workers_dev(self) -> None:
        self.replace("infrastructure/cloudflare/wrangler.toml", "workers_dev = false", "workers_dev = true")
        self.assert_fails_with("wrangler.toml: `workers_dev = true` is not allowed")

    def test_req_nfr_021_fails_when_an_app_wrangler_turns_on_preview_urls(self) -> None:
        self.replace("apps/review/wrangler.toml", "preview_urls = false", "preview_urls = true")
        self.assert_fails_with("apps/review/wrangler.toml: `preview_urls = true` is not allowed")

    def test_req_nfr_021_fails_without_the_audit_script(self) -> None:
        package = json.loads(self.read("package.json"))
        del package["scripts"]["audit:ci"]
        self.write("package.json", json.dumps(package))
        self.assert_fails_with("package.json: add the `audit:ci` script")

    def test_req_nfr_021_fails_when_the_toolchain_lane_drops_the_audit(self) -> None:
        self.replace("ops/ci/toolchain.sh", "pnpm audit:ci", "true")
        self.assert_fails_with("ci.yml: run `pnpm audit:ci`, directly or in ops/ci/toolchain.sh")

    def test_req_nfr_021_fails_when_ci_stops_calling_the_toolchain_lane(self) -> None:
        self.replace(CI, "run: bash ops/ci/toolchain.sh", "run: pnpm test")
        self.assert_fails_with("ci.yml: run `pnpm audit:ci`, directly or in ops/ci/toolchain.sh")

    def test_req_nfr_021_ac3_fails_when_staging_deploy_drops_a_required_check(self) -> None:
        self.replace(STAGING, "for check in parse toolchain; do", "for check in parse; do")
        self.assert_fails_with("must stop unless parse and toolchain succeeded for the commit")

    def test_req_nfr_021_ac3_fails_when_staging_deploy_only_warns(self) -> None:
        self.replace(STAGING, "              exit 1\n", "")
        self.assert_fails_with("must stop unless parse and toolchain succeeded for the commit")

    def test_req_nfr_021_ac3_fails_when_a_secret_is_read_before_the_check(self) -> None:
        self.replace(STAGING, "check-runs?check_name", "statuses?check_name")
        self.assert_fails_with("reads a secret before it checks for green runs")

    def test_req_nfr_021_ac10_fails_on_a_short_dependabot_cooldown(self) -> None:
        self.replace(".github/dependabot.yml", "default-days: 7", "default-days: 1")
        self.assert_fails_with("`github-actions` needs a cooldown of at least 7 days")

    def test_req_nfr_021_ac10_fails_on_a_short_pnpm_release_age(self) -> None:
        self.replace("pnpm-workspace.yaml", "minimumReleaseAge: 4320", "minimumReleaseAge: 60")
        self.assert_fails_with("set `minimumReleaseAge` to 4320 or more")

    def test_req_nfr_021_ac10_fails_when_pnpm_is_pinned_without_its_hash(self) -> None:
        package = json.loads(self.read("package.json"))
        package["packageManager"] = package["packageManager"].split("+")[0]
        self.write("package.json", json.dumps(package))
        self.assert_fails_with("`packageManager` must pin pnpm with its sha512 hash")

    def test_req_nfr_002_ac1_req_nfr_022_ac2_fails_on_another_hosting_service(self) -> None:
        self.write("apps/dashboard/vercel.json", "{}")
        self.assert_fails_with("apps/dashboard/vercel.json: configures another hosting service")

    def test_req_nfr_002_ac1_fails_on_a_configuration_without_a_worker(self) -> None:
        text = self.read("apps/api/wrangler.toml")
        self.write("apps/api/wrangler.toml", re.sub(r"(?m)^main = .*$", "", text, count=1))
        self.assert_fails_with("a runtime component is a Worker with a `main` entry")

    def test_req_nfr_002_ac2_fails_on_a_binding_outside_the_stack(self) -> None:
        text = self.read("apps/api/wrangler.toml")
        self.write("apps/api/wrangler.toml", text + '\n[[env.staging.hyperdrive]]\nbinding = "PG"\n')
        self.assert_fails_with("`hyperdrive` is not a binding of the technology stack")

    def test_req_nfr_002_ac2_fails_on_an_outside_service_without_an_adr(self) -> None:
        self.write("packages/models/src/other.ts", 'fetch("https://api.example-ai.com/v1");\n')
        self.assert_fails_with("`api.example-ai.com` is not a service of the technology stack")

    def test_req_nfr_022_ac2_fails_on_a_deploy_outside_the_reviewed_workflows(self) -> None:
        self.write("ops/ci/other.sh", "pnpm exec wrangler deploy --env staging\n")
        self.assert_fails_with("ops/ci/other.sh: only the reviewed deploy workflows deploy")

    def test_req_nfr_016_fails_when_another_workflow_reads_the_erasure_key(self) -> None:
        self.replace(
            ".github/workflows/staging-measure.yml",
            "    steps:\n",
            "    steps:\n      - name: Leak\n        env:\n"
            "          KEY: ${{ secrets.ERASURE_HASH_KEY }}\n        run: echo ok\n",
        )
        self.assert_fails_with("staging-measure.yml: job measure, step 1 reads ERASURE_HASH_KEY")

    def test_req_nfr_007_fails_on_a_route_in_staging_before_authentication(self) -> None:
        self.replace(
            "infrastructure/cloudflare/wrangler.toml",
            "[env.staging]\n",
            '[env.staging]\nroutes = [{ pattern = "api.example.org/*", zone_name = "example.org" }]\n',
        )
        self.assert_fails_with("`routes` in env.staging exposes a Worker without authentication")

    def test_req_nfr_007_fails_on_a_top_level_route_that_environments_inherit(self) -> None:
        self.replace(
            "infrastructure/cloudflare/wrangler.toml",
            "workers_dev = false\n",
            'workers_dev = false\nroute = "api.example.org/*"\n',
        )
        self.assert_fails_with("`route` in (top level) exposes a Worker")

    def test_req_nfr_007_fails_on_a_route_of_an_unlisted_app_worker(self) -> None:
        self.write(
            "apps/pipeline/wrangler.toml",
            'name = "pipeline"\nmain = "src/worker.ts"\ncompatibility_flags = ["fetch_redirect_error"]\n'
            'workers_dev = false\npreview_urls = false\n\n[env.production]\nroutes = [{ pattern = "pipeline.example.org", custom_domain = true }]\n',
        )
        self.assert_fails_with(
            "apps/pipeline/wrangler.toml: `routes` in env.production exposes a Worker"
        )

    def test_req_nfr_007_allows_the_route_of_a_worker_listed_as_authenticated(self) -> None:
        self.write(
            "apps/review/wrangler.toml",
            'name = "review"\nmain = "src/worker.ts"\ncompatibility_date = "2026-10-01"\n'
            'compatibility_flags = ["fetch_redirect_error"]\nworkers_dev = false\npreview_urls = false\n\n'
            "[env.staging]\nroutes = [{ pattern = \"review.example.org\", custom_domain = true }]\n\n"
            "[env.staging.observability]\nenabled = true\nhead_sampling_rate = 1\nredact_query_string = true\n",
        )
        self.assert_passes()

    def test_req_nfr_007_allows_a_route_in_preview(self) -> None:
        self.replace(
            "infrastructure/cloudflare/wrangler.toml",
            "[env.preview]\n",
            '[env.preview]\nroute = "preview.example.org/*"\n',
        )
        self.assert_passes()

    def test_req_nfr_007_fails_when_the_api_worker_drops_the_access_gate(self) -> None:
        self.replace("apps/api/src/worker.ts", "await refuseWithoutAccess", "await skipAccessGate")
        self.assert_fails_with("staging must verify the Access JWT")

    def test_req_nfr_021_fails_when_dashboard_traces_keep_query_strings(self) -> None:
        self.replace("apps/dashboard/wrangler.toml", "redact_query_string = true\n", "")
        self.assert_fails_with("set `redact_query_string = true`")

    def test_req_nfr_021_fails_when_fetch_follows_redirects_by_default(self) -> None:
        self.replace("apps/api/wrangler.toml", 'compatibility_flags = ["fetch_redirect_error"]\n', "")
        self.assert_fails_with("fetch_redirect_error")


if __name__ == "__main__":
    unittest.main()
