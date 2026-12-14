# Research Opportunity Intelligence Platform

This repository specifies a platform that turns scientific publications into scored software opportunities. The knowledge transfer (KT) documents in `docs/kt/` are the product source of truth; `README.md` is a summary that links to them (see `docs/kt/decisions/0002-kt-documents-are-source-of-truth.md`). The checked-in tree is that specification, the MIT `LICENSE`, the phase 1 foundation (`packages/models` and the pnpm workspace), the model-call helper `callModel` (`packages/models`), the versioned triage, extraction, and analysis prompts (`packages/prompts`), the embedding call and the vector store with semantic search (`packages/vector-store`), Cloudflare infrastructure scaffolding (`infrastructure/cloudflare`), the pipeline collector mappers (`apps/pipeline`), the owner review tool for triage and extraction output (`apps/review`, ADR 0116), the thin slice with its stub candidate pipeline, `slice` command, and one read route (`apps/pipeline`, `apps/api`, ADR 0117), the eval runner and benchmark command of the model-backed steps (`agents/extraction`), the Tavily search tool of Market Analysis and Competition (`agents/market`, ADR 0126), and their search recordings, prompts, golden sets, and eval runner (ADR 0129), and the six real agent steps of the candidate Workflow with their model-call limit and re-drive (`apps/pipeline`, ADR 0134 to ADR 0136, ADR 0138), and the scoring engine with score model version 1, which the candidate pipeline uses (`packages/scoring`, ADR 0151), and the score calibration: its method, the `calibrate` command, and the blind ranking page of the review tool (ADR 0152), and the accounts core of the data API Worker: invitations, one-time sign-in links, sessions, roles, request integrity, abuse limits, the audit log, account settings and deletion, and Resend delivery reports, in local and preview only (`apps/api`, ADR 0153, ADR 0154), and the first step of the data API: the opportunity list with filters and a cursor, the detail with its review panel, and the score review write, behind a session (`apps/api`, ADR 0155). The dashboard, the rest of the data API, and the remaining packages described in the KT documents are not implemented yet.

Planned layout:

- `apps/dashboard`, `apps/api` (present; the auth and admin routes and the data API routes), `apps/pipeline` (present; fixture mappers and the `slice` command), and `apps/review` (present; owner review tool)
- `agents/extraction` (present; eval runner and benchmark), `agents/analysis` (golden sets only), `agents/market` (present; the Tavily search tool, search recordings, and golden sets), and `agents/startup`
- `packages/vector-store` (present; vector writes, deletes, and search), `packages/prompts` (present), `packages/scoring` (present; the scoring engine), and `packages/models` (present)
- `infrastructure/cloudflare` (present)
- `ops/ci` (present; the CI lane scripts, ADR 0132), `ops/git-hooks` (present; the opt-in pre-push hook), and `agent/` (present; the owner and proof routing maps)

The intended stack is Cloudflare Workers, Workflows, Queues, D1, R2, Vectorize, and AI Gateway; Next.js on Workers (OpenNext) with Tailwind CSS; and plain TypeScript agents on Workers AI models through AI Gateway, with Anthropic only as the eval judge (ADR 0049). Academic sources named in the KT documents are OpenAlex, arXiv, and Semantic Scholar.

Do not invent credentials, commit secrets, or add a second license. Open a pull request instead of committing to `main`.

## Checks

- One command: `pnpm check` (or `make check`) runs `scripts/ci-local.sh`, the same lanes in `ops/ci/` that the `parse` and `toolchain` checks run in CI (REQ-TEST-009, ADR 0132). `pnpm check:fast` runs the Python checks, lint, and the format check. Change a gate in its lane script, not in the workflow. `agent/owner-map.json` and `agent/test-map.json` give every path an owner area and a proof command; add a route when you add a top-level file or directory.
- Configuration check: `python3 scripts/check-config.py` from the repository root (after `install`, or after `python3 -m pip install -r scripts/requirements.txt`). It parses every JSON and YAML file and the frontmatter of `.cursor/rules/*.mdc`. CI runs the same script.
- KT check: `python3 scripts/check-kt.py` from the repository root. It checks frontmatter, file size limits (400 lines and 25 KiB per file, 40 requirements per requirement file), directory indexes, relative links, and requirement IDs in `docs/kt/`. CI runs the same script.
- Workspace check: run the `install` command from `.cursor/environment.json`. That command installs `scripts/requirements.txt`, checks Node 24, and runs `pnpm install --frozen-lockfile`.
- Golden-set check: `python3 scripts/check-golden-sets.py` from the repository root (REQ-TEST-005, REQ-TEST-006). It checks references, verbatim extraction quotes, the triage rule, range widths, enums, and the coverage of the eight industries in `agents/*/evals`. CI runs the same script.
- Hardening check: `python3 scripts/check-hardening.py` from the repository root (REQ-NFR-021). It fails when a workflow action is not SHA-pinned, `actions/checkout` keeps credentials, `permissions` is missing, Dependabot or CODEOWNERS loses coverage, or `wrangler.toml` turns on workers.dev. CI runs the same script; run `pnpm audit:ci` for the dependency gate.
- Repository audit (ratchet gate): `.github/workflows/jankurai.yml` runs the Jankurai audit on every pull request and push to `main` (REQ-TEST-008, ADR 0131, ADR 0133). It reports a score and findings in the job summary and the artifact `jankurai-report`, and `scripts/check-jankurai-ratchet.py` fails the job only on a regression against `agent/baselines/main.repo-score.json` (a lower score, a new cap, a new hard finding, or a changed policy). Do not add unchecked casts or secret-like literals; when you move a finding to another file or improve the score, replace the baseline with the `repo-score.json` of the run's artifact and say why. Locally, on Linux x86-64 only: `jankurai audit . --full --mode ratchet --no-score-history --baseline agent/baselines/main.repo-score.json --json /tmp/jankurai.json --md /tmp/jankurai.md`, then `python3 scripts/check-jankurai-ratchet.py /tmp/jankurai.json`. Write the reports outside the repository: a `.jankurai/` folder in it counts as an unowned path in the next run.
- Toolchain: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test:unit`, `pnpm test:integration`, `pnpm check:scripts`, and `pnpm check:traceability` (REQ-TEST-001). CI runs them in `.github/workflows/ci.yml`.

## KT documents

- Check every change against `docs/kt/requirements/`. Name the REQ-IDs a pull request implements or changes, and name the REQ-ID a test verifies in the test's name.
- Update the affected KT document or requirement in the same pull request as a behavior change. Record decisions as ADRs in `docs/kt/decisions/`.
- Keep files small: one topic per file, and split a file into a directory with a `README.md` index before it reaches the limits. Every directory in `docs/kt/` has a `README.md` that links every file in it.
- Write KT documents in English. Never reuse a REQ-ID; set `Status: dropped` instead of deleting a requirement.
- The test strategy is in `docs/kt/test/`.

## Repository conventions

- The license is MIT. Keep `LICENSE` and the License section of `README.md` in agreement.
- Put API keys and Cloudflare tokens in Cursor environment secrets or GitHub Actions secrets, never in the repository.
- Markdown: other files may add instructions but must not contradict the KT documents in `docs/kt/`. Use a fenced code block with a language tag for commands, JSON, YAML, and diagrams. Keep secrets, tokens, and local machine paths out.
- JSON: commit strict JSON, with no comments and no trailing commas. Keep secrets, snapshot IDs, and machine-local paths out. `.cursor/environment.json` holds `install` and, when a server exists, `start`; dependency installs go in `install` and long-running processes in `start`.
- YAML: name the GitHub Actions secret or Cursor environment secret instead of writing a secret value. Quote values that contain `:`, `#`, or leading wildcard characters. Keep `.cursor/config/bugbot.yaml` to the documented Bugbot keys: `version`, `triggers`, `review`, `prSummary`, and `autofix`.
- `.claude/settings.json` denies Claude Code reads of `.env` files, Wrangler's local secret files (`.dev.vars`), `*.pem` files, and `secrets/**` directories. Deny rules have no exceptions, so `.env.*` also covers `.env.example`.

## Cursor Cloud specific instructions

- The Cloud Agent base is Cursor's default image. There is no Dockerfile and no `start` command, because nothing needs to stay running. Add `start` only when a long-running process exists.
- `install` in `.cursor/environment.json` checks that `README.md` and `LICENSE` are present, that `git`, `node`, and `python3` are on `PATH`, requires Node 24 (ADR 0008; uses nvm when available, otherwise `scripts/ensure-node24.sh` downloads a checksum-verified Node 24 into `~/.cache/roi-node24`), enables Corepack and prepares pnpm `10.18.2`, installs `scripts/requirements.txt`, and runs `pnpm install --frozen-lockfile`. Run that same command from the repository root to confirm the workspace. It is safe to run more than once; keep it idempotent when you extend it.
- `.cursor/worktrees.json` runs the same README, LICENSE, Node 24, Corepack/pnpm, and `pnpm install --frozen-lockfile` steps when Cursor creates a worktree (it does not reinstall `scripts/requirements.txt`).
- `.cursor/mcp.json` has no project MCP servers until agents need a live external system. There is no `hooks.json` until a hook script exists. Do not add empty project skills, hooks, or MCP servers for completeness.
- Product guidance lives in `docs/kt/`. Configuration, KT, and hardening checks are `python3 scripts/check-config.py`, `python3 scripts/check-kt.py`, and `python3 scripts/check-hardening.py`. Workspace toolchain gates are `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test:unit`, `pnpm test:integration`, `pnpm check:scripts`, and `pnpm check:traceability`.
- Store OpenAlex, model-provider, and Cloudflare credentials in the Cursor environment Secrets tab. Do not write them into this file or into `environment.json`.
- A saved Cloud Agent environment uses this file only after its environment.json location points at `.cursor/environment.json`. Until then, the saved install command remains the one stored in the dashboard.
