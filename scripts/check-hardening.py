"""Check the repository and CI hardening rules of REQ-NFR-021.

Run from the repository root: python3 scripts/check-hardening.py

A rule that is only written down gets undone by a later change, so each rule is checked
here, in CI, on every pull request. Rules (see docs/kt/decisions/0033-repository-hardening-guardrails.md):

1. Every `uses:` in a workflow is pinned to a full commit SHA.
2. Every `actions/checkout` sets `persist-credentials: false`.
3. Every workflow sets `permissions` at the top level.
4. No workflow uses `pull_request_target`, and a workflow that runs on `pull_request`
   does not use secrets.
5. No `run:` script interpolates event data or workflow inputs (script injection).
6. Dependabot covers github-actions, pip, and npm.
7. CODEOWNERS has a default owner (`*`).
8. Every `wrangler.toml` (the pipeline's and each app's) turns off workers.dev and preview URLs
   and never turns them on.
9. CI audits the dependencies (`audit:ci` in package.json, and in ci.yml or the
   ops/ci/toolchain.sh lane it calls).
10. A workflow that runs on `workflow_run` limits it to `branches: [main]`, and no job passes
    `secrets: inherit` to a called workflow (ADR 0046).
11. No job calls (`uses:`) a local workflow whose jobs use an `environment`. Environment
    secrets do not reach a job of a called workflow, so it would run with empty credentials;
    start such a workflow as its own run with `gh workflow run` instead (ADR 0046).
12. A job that uses an `environment` runs only on `main`: its `if` contains
    `github.ref == 'refs/heads/main'`, so a branch cannot read the environment's secrets
    even when the environment's branch policy is changed (ADR 0074).
13. A job that uses an `environment` puts no secret in its job-level `env`: secrets go to
    the steps that need them, so dependency install scripts never see them (ADR 0074).
14. `ERASURE_HASH_KEY` appears only in the deploy workflows, which upload it as a Worker
    secret. No other workflow may read the key of the erasure list (REQ-NFR-016, ADR 0123).
15. No Worker configuration gives a Worker a `route`, `routes`, or a custom domain outside
    the `local` and `preview` environments, unless `AUTHENTICATED_ROUTES` names the Worker
    and the ADR of the authentication in front of it. The phase 4 authentication pull request
    adds the dashboard and API there after its security review (REQ-NFR-007, ADR 0058,
    ADR 0123).
16. Rules 4 and 12 have one exception: the pull-request eval workflow of ADR 0006 may use
    secrets on `pull_request`, but only in a job that uses the `evals` environment and whose
    `if` contains SAME_REPO_GUARD, so code from a fork never reads them, and the environment's
    required reviewer approves each run (REQ-TEST-004, ADR 0143). Its other jobs use no secret.
17. `staging-deploy.yml` refuses a commit without a successful `parse` and `toolchain` check
    run, in a step before the first step that reads a secret (REQ-NFR-021 AC3).
18. New dependency versions wait: every Dependabot ecosystem has a cooldown of at least seven
    days, `minimumReleaseAge` of pnpm is at least three days, and `packageManager` pins pnpm
    with its hash (REQ-NFR-021 AC10, ADR 0074).
19. The platform runs on Cloudflare Workers only (REQ-NFR-002, REQ-NFR-022). Every binding of a
    Wrangler configuration is in PLATFORM_BINDINGS and every outside service the runtime calls
    is in RUNTIME_HOSTS, each with its ADR; no file configures another hosting service; and only
    DEPLOY_FILES run `wrangler deploy`.
20. On staging the API Worker verifies the Access JWT on every request except the provider
    webhook (`apps/api/src/worker.ts` calls `refuseWithoutAccess` / `verifyAccessToken`).
    A session cookie alone is not enough (REQ-NFR-007).
21. Dashboard, API, and review redact query strings in staging (and production, when that
    environment exists) traces (REQ-NFR-021 AC13, ADR 0121).
22. Every Wrangler configuration enables `fetch_redirect_error`, or uses a compatibility date
    of 2026-12-22 or later, so outbound `fetch` does not follow redirects by default.
"""

from __future__ import annotations

import json
import os
import pathlib
import re
import sys
import tomllib

import yaml

ROOT = pathlib.Path(".")
WORKFLOWS = sorted((ROOT / ".github" / "workflows").glob("*.yml"))
SHA_PIN = re.compile(r"^[^@\s]+@[0-9a-f]{40}$")
UNTRUSTED = re.compile(
    r"\$\{\{\s*(github\.event\.|github\.head_ref|inputs\.|github\.event_name\s*==)", re.I
)

MAIN_GUARD = "github.ref == 'refs/heads/main'"

# Rule 16: the one workflow that may read secrets on `pull_request`, in this environment only.
PR_EVAL_WORKFLOWS = {"evals.yml": "evals"}
SAME_REPO_GUARD = "github.event.pull_request.head.repo.full_name == github.repository"

# Rule 14: the workflows that upload the erasure-list key as a Worker secret.
ERASURE_KEY_WORKFLOWS = {"staging-deploy.yml", "production-deploy.yml", "product-deploy.yml"}

# Rule 15: environments where a Worker may have a route before authentication exists.
UNAUTHENTICATED_ROUTE_ENVIRONMENTS = {"local", "preview"}
ROUTE_KEYS = ("route", "routes")

# Rule 15: Workers that may have a route because every request is authenticated, with the
# ADR that says how. Adding one is a reviewed change of this code-owned file (ADR 0123).
AUTHENTICATED_ROUTES = {
    # Cloudflare Access in front, and the Worker verifies the Access token on every API
    # request and refuses all requests while unconfigured (REQ-REV-005).
    "apps/review/wrangler.toml": "ADR 0116",
    # The dashboard is the staging site. Cloudflare Access allows only the owner, the Worker
    # verifies the Access token on every request, and `/api/` and `/auth/` are forwarded to the
    # API Worker. The API verifies the Access JWT on every request except the provider webhook,
    # then still needs a session for data and admin routes (REQ-NFR-007, ADR 0182, ADR 0193,
    # ADR 0194). The API Worker itself has no public route.
    "apps/dashboard/wrangler.toml": "ADR 0194",
    "apps/api/wrangler.toml": "ADR 0182",
}

# Rule 17.
REQUIRED_DEPLOY_CHECKS = ("parse", "toolchain")

# Rule 18.
MIN_COOLDOWN_DAYS = 7
MIN_RELEASE_AGE_MINUTES = 3 * 24 * 60
PINNED_PNPM = re.compile(r"^pnpm@\d+\.\d+\.\d+\+sha512\.[0-9a-f]{128}$")

# Rule 19: the keys of a Wrangler configuration that bind a platform service, with the record
# that added it to docs/kt/architecture/technology-stack.md.
PLATFORM_BINDINGS = {
    "ai": "ADR 0049",
    "assets": "ADR 0012, ADR 0116",
    "d1_databases": "ADR 0004",
    "durable_objects": "ADR 0017",
    "queues": "ADR 0004",
    "r2_buckets": "ADR 0004",
    "services": "ADR 0182",
    "triggers": "ADR 0004",
    "vectorize": "ADR 0004",
    "workflows": "ADR 0003",
}
# The keys that configure the Worker itself and reach no other service.
WORKER_KEYS = {
    "compatibility_date", "compatibility_flags", "main", "migrations", "name", "observability",
    "preview_urls", "route", "routes", "vars", "workers_dev",
}
# The hosts the runtime code names, with the record of the service behind them.
RUNTIME_HOSTS = {
    "api.cloudflare.com": "the platform itself",
    "developers.cloudflare.com": "documentation link in a price table",
    "api.openalex.org": "academic source (data sources)",
    "openalex.org": "academic source (data sources)",
    "arxiv.org": "academic source (data sources)",
    "export.arxiv.org": "academic source (data sources)",
    "doi.org": "link to a publication",
    "api.github.com": "alert issues (ADR 0032)",
    "api.resend.com": "email (ADR 0011)",
    "api.tavily.com": "web search (ADR 0126)",
    "docs.tavily.com": "documentation link in a price table (ADR 0126)",
    "wispel.cc": "the platform's own site (ADR 0026)",
    "api.internal": "service binding of the dashboard (ADR 0182)",
    "dashboard.invalid": "placeholder base of a relative URL",
}
RUNTIME_SOURCES = (
    "apps/*/src", "apps/*/web", "packages/*/src", "agents/market/src", "infrastructure/cloudflare/src",
)
HOST = re.compile(r"https?://([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)")
OTHER_HOSTING = {
    "vercel.json", "netlify.toml", "fly.toml", "render.yaml", "railway.json", "railway.toml",
    "Procfile", "Dockerfile", "app.yaml", "firebase.json", "amplify.yml", "serverless.yml",
    "docker-compose.yml", "compose.yaml",
}
DEPLOY_FILES = {
    ".github/workflows/staging-deploy.yml",
    ".github/workflows/production-deploy.yml",
    ".github/workflows/review-deploy.yml",
    "ops/ci/product-deploy.sh",
}
SKIPPED_DIRECTORIES = {"node_modules", "dist", ".git", ".next", ".open-next", ".wrangler"}

errors: list[str] = []


def fail(message: str) -> None:
    errors.append(message)


def triggers(workflow: dict) -> set[str]:
    # PyYAML reads the key `on` as the boolean True.
    value = workflow.get("on", workflow.get(True, {}))
    if isinstance(value, str):
        return {value}
    if isinstance(value, list):
        return set(value)
    return set(value or {})


def check_workflows() -> None:
    if not WORKFLOWS:
        fail("no workflows found in .github/workflows")
    for path in WORKFLOWS:
        text = path.read_text()
        workflow = yaml.safe_load(text)
        name = path.name
        if "permissions" not in workflow:
            fail(f"{name}: set `permissions` at the top level (least privilege)")
        events = triggers(workflow)
        if "pull_request_target" in events:
            fail(f"{name}: pull_request_target is not allowed")
        pr_eval = name in PR_EVAL_WORKFLOWS
        if "pull_request" in events and not pr_eval and re.search(r"\bsecrets\.", text):
            fail(f"{name}: a workflow that runs on pull_request must not use secrets")
        run_trigger = (workflow.get("on", workflow.get(True, {})) or {})
        if "workflow_run" in events:
            if not isinstance(run_trigger, dict) or run_trigger["workflow_run"].get("branches") != ["main"]:
                fail(f"{name}: limit `workflow_run` to `branches: [main]`")
        for job_name, job in (workflow.get("jobs") or {}).items():
            if pr_eval:
                check_pr_eval_job(name, job_name, job)
            elif "environment" in job:
                if MAIN_GUARD not in str(job.get("if", "")):
                    fail(f"{name}: job {job_name} uses an environment; add `if: {MAIN_GUARD}`")
                if any("secrets." in str(value) for value in (job.get("env") or {}).values()):
                    fail(
                        f"{name}: job {job_name} uses an environment; move secrets from the job "
                        "`env` to the steps that need them"
                    )
            if job.get("secrets") == "inherit":
                fail(f"{name}: job {job_name} must not pass `secrets: inherit`")
            called = job.get("uses")
            if isinstance(called, str) and called.startswith("./.github/workflows/"):
                target = ROOT / called[2:].split("@")[0]
                target_jobs = (yaml.safe_load(target.read_text()) or {}).get("jobs") or {} if target.is_file() else {}
                if any("environment" in (called_job or {}) for called_job in target_jobs.values()):
                    fail(
                        f"{name}: job {job_name} calls {target.name}, which uses an environment; "
                        "its secrets would be empty, so start it with `gh workflow run`"
                    )
            for index, step in enumerate(job.get("steps") or []):
                if "ERASURE_HASH_KEY" in json.dumps(step) and name not in ERASURE_KEY_WORKFLOWS:
                    fail(
                        f"{name}: job {job_name}, step {index + 1} reads ERASURE_HASH_KEY; only "
                        "the deploy workflows may (ADR 0123)"
                    )
                where = f"{name}: job {job_name}, step {index + 1}"
                uses = step.get("uses")
                if uses and not uses.startswith("./") and not SHA_PIN.match(uses):
                    fail(f"{where}: pin `{uses}` to a full commit SHA")
                if uses and uses.startswith("actions/checkout@"):
                    persist = (step.get("with") or {}).get("persist-credentials")
                    if persist is not False:
                        fail(f"{where}: actions/checkout needs `persist-credentials: false`")
                run = step.get("run")
                if run and UNTRUSTED.search(run):
                    fail(f"{where}: pass event data or inputs through `env`, not into `run`")


def check_pr_eval_job(name: str, job_name: str, job: dict) -> None:
    """Rule 16: in the pull-request eval workflow, only the guarded `evals` job reads secrets."""
    environment = PR_EVAL_WORKFLOWS[name]
    uses_secrets = "secrets." in json.dumps(job)
    if "environment" not in job and not uses_secrets:
        return
    if job.get("environment") != environment:
        fail(f"{name}: job {job_name} reads secrets or an environment; use `environment: {environment}`")
    if SAME_REPO_GUARD not in str(job.get("if", "")):
        fail(f"{name}: job {job_name} uses an environment; add `if: {SAME_REPO_GUARD}`")
    if any("secrets." in str(value) for value in (job.get("env") or {}).values()):
        fail(
            f"{name}: job {job_name} uses an environment; move secrets from the job "
            "`env` to the steps that need them"
        )


def check_dependabot() -> None:
    config = yaml.safe_load((ROOT / ".github" / "dependabot.yml").read_text())
    covered = {u.get("package-ecosystem") for u in config.get("updates", [])}
    for ecosystem in ("github-actions", "pip", "npm"):
        if ecosystem not in covered:
            fail(f"dependabot.yml: add the `{ecosystem}` ecosystem")


def check_codeowners() -> None:
    lines = (ROOT / ".github" / "CODEOWNERS").read_text().splitlines()
    if not any(re.match(r"^\*\s+@\S+", line) for line in lines):
        fail("CODEOWNERS: add a default owner line `* @owner` so no path is unowned")


def wrangler_configs() -> list[pathlib.Path]:
    """Every Wrangler configuration of the repository: the pipeline's and each app's (ADR 0115)."""
    found = {ROOT / "infrastructure" / "cloudflare" / "wrangler.toml"}
    for pattern in ("apps/*/wrangler.toml", "infrastructure/*/wrangler.toml"):
        found.update(ROOT.glob(pattern))
    return sorted(found)


def check_wrangler() -> None:
    for path in wrangler_configs():
        name = path.as_posix()
        if not path.is_file():
            fail(f"{name}: missing")
            continue
        text = path.read_text()
        for key in ("workers_dev", "preview_urls"):
            top = re.search(rf"^{key}\s*=\s*(\w+)", text, re.M)
            if not top or top.group(1) != "false":
                fail(f"{name}: set `{key} = false` at the top level")
            if re.search(rf"^\s*{key}\s*=\s*true", text, re.M):
                fail(f"{name}: `{key} = true` is not allowed")
        date = re.search(r'^compatibility_date\s*=\s*"(\d{4}-\d{2}-\d{2})"', text, re.M)
        flags = re.search(r"^compatibility_flags\s*=\s*\[(.*?)\]", text, re.M | re.S)
        flag_text = flags.group(1) if flags else ""
        date_ok = date is not None and date.group(1) >= "2026-12-22"
        if not date_ok and "fetch_redirect_error" not in flag_text:
            fail(
                f"{name}: set `fetch_redirect_error` or compatibility_date 2026-12-22 so "
                "outbound fetch does not follow redirects by default"
            )


def check_api_access() -> None:
    """Rule 20: the staging API Worker verifies the Access JWT except on the provider webhook."""
    path = ROOT / "apps" / "api" / "src" / "worker.ts"
    if not path.is_file():
        fail("apps/api/src/worker.ts: missing")
        return
    text = path.read_text()
    if "refuseWithoutAccess" not in text or "await refuseWithoutAccess" not in text:
        fail(
            "apps/api/src/worker.ts: staging must verify the Access JWT on every request "
            "except the provider webhook (REQ-NFR-007)"
        )
    if "/auth/webhooks/resend" not in text:
        fail("apps/api/src/worker.ts: name the provider webhook path that skips the Access gate")


def check_query_redaction() -> None:
    """Rule 21: dashboard, API, and review redact query strings wherever observability is on."""
    for relative in (
        "apps/dashboard/wrangler.toml",
        "apps/api/wrangler.toml",
        "apps/review/wrangler.toml",
    ):
        path = ROOT / relative
        if not path.is_file():
            fail(f"{relative}: missing")
            continue
        text = path.read_text()
        if "[env.staging.observability]" not in text:
            fail(f"{relative}: staging needs an observability table")
            continue
        if "redact_query_string = true" not in text:
            fail(f"{relative}: set `redact_query_string = true` on staging observability")
        if re.search(r"^redact_query_string\s*=\s*false", text, re.M):
            fail(f"{relative}: `redact_query_string = false` is not allowed")
        if "[env.production.observability]" in text and text.count("redact_query_string = true") < 2:
            fail(f"{relative}: production observability must also redact query strings")


def check_routes() -> None:
    for path in wrangler_configs():
        if not path.is_file() or path.as_posix() in AUTHENTICATED_ROUTES:
            continue
        config = tomllib.loads(path.read_text())
        # Top-level keys are what an environment without its own value inherits.
        sections = {"(top level)": config}
        for env_name, env in (config.get("env") or {}).items():
            if env_name not in UNAUTHENTICATED_ROUTE_ENVIRONMENTS:
                sections[f"env.{env_name}"] = env
        for where, section in sections.items():
            for key in ROUTE_KEYS:
                if key in section:
                    fail(
                        f"{path.as_posix()}: `{key}` in {where} exposes a Worker without "
                        "authentication; routes are allowed only in local and preview, or for a "
                        "Worker listed in AUTHENTICATED_ROUTES (ADR 0123)"
                    )


def check_audit() -> None:
    package = json.loads((ROOT / "package.json").read_text())
    if "audit:ci" not in package.get("scripts", {}):
        fail("package.json: add the `audit:ci` script")
    # ci.yml may run the audit itself or through the toolchain lane it calls (ADR 0132).
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text()
    lane = ROOT / "ops" / "ci" / "toolchain.sh"
    if "run: bash ops/ci/toolchain.sh" in ci and lane.is_file():
        ci += lane.read_text()
    if "pnpm audit:ci" not in ci:
        fail("ci.yml: run `pnpm audit:ci`, directly or in ops/ci/toolchain.sh")


def check_staging_gate() -> None:
    path = ROOT / ".github" / "workflows" / "staging-deploy.yml"
    if not path.is_file():
        fail("staging-deploy.yml: missing")
        return
    for job_name, job in (yaml.safe_load(path.read_text()).get("jobs") or {}).items():
        for step in job.get("steps") or []:
            run = str(step.get("run", ""))
            if "check-runs" in run:
                listed = re.search(r"for check in ([^;]+);", run)
                names = listed.group(1).split() if listed else []
                missing = [check for check in REQUIRED_DEPLOY_CHECKS if check not in names]
                if missing or '!= "success"' not in run or "exit 1" not in run:
                    fail(
                        f"{path.name}: job {job_name} must stop unless "
                        f"{' and '.join(REQUIRED_DEPLOY_CHECKS)} succeeded for the commit"
                    )
                if step.get("if") or step.get("continue-on-error"):
                    fail(f"{path.name}: job {job_name} must always run the check of green runs")
                break
            if "secrets." in json.dumps(step):
                fail(f"{path.name}: job {job_name} reads a secret before it checks for green runs")
                break
        else:
            fail(f"{path.name}: job {job_name} does not check for green runs of the commit")


def check_release_age() -> None:
    config = yaml.safe_load((ROOT / ".github" / "dependabot.yml").read_text())
    for update in config.get("updates", []):
        days = (update.get("cooldown") or {}).get("default-days", 0)
        if days < MIN_COOLDOWN_DAYS:
            fail(
                f"dependabot.yml: `{update.get('package-ecosystem')}` needs a cooldown of at "
                f"least {MIN_COOLDOWN_DAYS} days"
            )
    workspace = yaml.safe_load((ROOT / "pnpm-workspace.yaml").read_text())
    if workspace.get("minimumReleaseAge", 0) < MIN_RELEASE_AGE_MINUTES:
        fail(f"pnpm-workspace.yaml: set `minimumReleaseAge` to {MIN_RELEASE_AGE_MINUTES} or more")
    package = json.loads((ROOT / "package.json").read_text())
    if not PINNED_PNPM.match(package.get("packageManager", "")):
        fail("package.json: `packageManager` must pin pnpm with its sha512 hash")


def repository_files() -> list[pathlib.Path]:
    found = []
    for directory, names, files in os.walk(ROOT):
        names[:] = [name for name in names if name not in SKIPPED_DIRECTORIES]
        found += [pathlib.Path(directory) / name for name in files]
    return sorted(found)


def check_platform() -> None:
    known = PLATFORM_BINDINGS.keys() | WORKER_KEYS
    for path in wrangler_configs():
        if not path.is_file():
            continue
        config = tomllib.loads(path.read_text())
        sections = [config, *(config.get("env") or {}).values()]
        for key in sorted({key for section in sections for key in section} - known - {"env"}):
            fail(
                f"{path.as_posix()}: `{key}` is not a binding of the technology stack; add it "
                "with an ADR (REQ-NFR-002)"
            )
        if not config.get("main"):
            fail(f"{path.as_posix()}: a runtime component is a Worker with a `main` entry")
    for path in repository_files():
        name = path.as_posix()
        if path.name in OTHER_HOSTING:
            fail(f"{name}: configures another hosting service; the platform runs on Workers")
        if path.suffix not in {".yml", ".yaml", ".sh"} and path.name != "package.json":
            continue
        code = "\n".join(
            line for line in path.read_text().splitlines() if not line.lstrip().startswith("#")
        )
        if re.search(r"\b(?:wrangler|opennextjs-cloudflare)\s+deploy\b(?!ments)", code):
            if name not in DEPLOY_FILES:
                fail(f"{name}: only the reviewed deploy workflows deploy a Worker (REQ-NFR-022)")
    for pattern in RUNTIME_SOURCES:
        for directory in ROOT.glob(pattern):
            for path in sorted([*directory.rglob("*.ts"), *directory.rglob("*.tsx")]):
                if ".test." in path.name or "test" in path.relative_to(ROOT).parts:
                    continue
                for host in sorted(set(HOST.findall(path.read_text()))):
                    if host not in RUNTIME_HOSTS:
                        fail(
                            f"{path.as_posix()}: `{host}` is not a service of the technology "
                            "stack; add it with an ADR (REQ-NFR-002)"
                        )


def main() -> None:
    check_workflows()
    check_dependabot()
    check_codeowners()
    check_wrangler()
    check_routes()
    check_api_access()
    check_query_redaction()
    check_audit()
    check_staging_gate()
    check_release_age()
    check_platform()
    if errors:
        for error in errors:
            print(f"hardening error: {error}")
        sys.exit(1)
    print(
        f"hardening ok: {len(WORKFLOWS)} workflows, dependabot, CODEOWNERS, wrangler, routes, "
        "API Access, query redaction, audit, staging gate, release age, platform"
    )


main()
