#!/usr/bin/env bash
# Lane `evals`: the live eval job of .github/workflows/evals.yml (REQ-TEST-004, ADR 0006, ADR 0143)
# and the manual round of .github/workflows/benchmark.yml (ADR 0187).
# It is not a lane of scripts/ci-local.sh, because `run` calls Workers AI through AI Gateway and
# needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.
#
#   ops/ci/evals.sh plan <base commit> <plan file>        # no network, no secret
#   ops/ci/evals.sh plan-round <step|every> <plan file>   # no network, no secret
#   ops/ci/evals.sh step <plan file> <step> <out dir>     # one step, gated
#   ops/ci/evals.sh models                                # retirement dates of the pinned models
#
# `plan` writes the affected steps and their configured models as JSON, and, when
# $GITHUB_OUTPUT is set, `runnable=true|false` and `steps=<JSON list>` for the job matrix. `step`
# runs one runnable step on its configured model with `--gate --no-judge`, and fails when a run
# falls below the step's threshold minus its tolerance. With EVAL_REUSE=true, `plan` leaves out a
# step that passed before on the same inputs (ADR 0204); that needs `gh` with a token that reads
# the artifacts of $GITHUB_REPOSITORY. EVAL_RUNS (3), EVAL_GATEWAY (roi-evals),
# and EVAL_BUDGET_EUR (3, per step) override the defaults.
#
# `plan-round` plans one step, or every step, whatever changed. Two variables change what `step`
# runs, for a manual round: EVAL_MODELS=candidates runs the step's default candidates instead of
# the configured model and compares them without a gate, so one weak candidate does not fail the
# round; EVAL_INJECTION=true runs the adversarial set (REQ-NFR-006, ADR 0150).
# shellcheck source=ops/ci/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

summary() {
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    printf '%s\n' "$*" >>"$GITHUB_STEP_SUMMARY"
  else
    printf '%s\n' "$*"
  fi
}

# Reads a JSON plan with Node, which the lane has anyway.
plan_field() {
  node -e '
    const plan = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const field = process.argv[2];
    if (field === "price-table") console.log(plan.PriceTable);
    const runnable = plan.Evals.filter((e) => e.Runnable);
    const find = (step) => runnable.find((e) => e.Step === step);
    if (field === "steps") console.log(JSON.stringify(runnable.filter((e) => !e.PassedBefore).map((e) => e.Step)));
    if (field === "fingerprint") console.log(find(process.argv[3])?.Fingerprint ?? "");
    if (field === "model") console.log(find(process.argv[3])?.Model ?? "");
    if (field === "table") for (const e of plan.Evals) console.log(`| ${e.Step} | ${e.Model === null ? "no benchmark step" : "`" + e.Model + "`"} | ${e.PromptVersion ?? ""} | ${e.PassedBefore ? "passed before on the same inputs" : e.Runnable ? "runs" : "not run"} |`);
  ' "$@"
}

# Marks the evals of plan $1 that passed before on the same inputs (ADR 0204): the job uploads an
# artifact named after the step and its fingerprint when an eval passes. Only an artifact of a
# branch in this repository counts, because a fork's run could upload any name. A failed lookup
# runs the eval. Without EVAL_REUSE=true, nothing is looked up.
mark_passed() {
  local file="$1" name count
  local -a passed=()
  if [ "${EVAL_REUSE:-false}" != true ]; then
    return
  fi
  step "Look up evals that passed on the same inputs"
  while read -r name; do
    count="$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?per_page=100&name=$name" \
      --jq '[.artifacts[] | select((.expired | not) and .workflow_run.repository_id != null and .workflow_run.head_repository_id == .workflow_run.repository_id)] | length')" || count=0
    if [[ "$count" =~ ^[1-9][0-9]*$ ]]; then
      echo "$name: passed before"
      passed+=("$name")
    fi
  done < <(node -e '
    const plan = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    for (const e of plan.Evals) if (e.Runnable && e.Fingerprint) console.log(`eval-pass-${e.Step}-${e.Fingerprint}`);
  ' "$file")
  node -e '
    const fs = require("fs");
    const [file, ...passed] = process.argv.slice(1);
    const plan = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const e of plan.Evals) e.PassedBefore = passed.includes(`eval-pass-${e.Step}-${e.Fingerprint}`);
    fs.writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`);
  ' "$file" ${passed[@]+"${passed[@]}"}
}

plan() {
  local base="$1" out="$2" work paths
  local -a options=()
  work="$(mktemp -d)"
  paths="$work/paths"
  step "Changed files since $base"
  git diff --name-only "$base" HEAD >"$paths"
  wc -l <"$paths"
  step "Build the eval planner"
  pnpm --filter "@roi/pipeline..." run build >/dev/null
  step "Plan the evals"
  git ls-tree -r HEAD >"$work/tree"
  # The configured models of the base commit, so only the steps whose values changed run. Without
  # them, a change of the file affects every step.
  if git show "$base:apps/pipeline/src/model-config.ts" >"$work/base-models.mts" 2>/dev/null; then
    options+=(--base-models "$work/base-models.mts")
  fi
  pnpm --silent --filter @roi/pipeline run eval-plan "$paths" --tree "$work/tree" \
    ${options[@]+"${options[@]}"} >"$out"
  mark_passed "$out"
  cat "$out"
  finish
  local steps runnable=false
  steps="$(plan_field "$out" steps)"
  if [ "$steps" != "[]" ]; then
    runnable=true
  fi
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "runnable=$runnable" >>"$GITHUB_OUTPUT"
    echo "steps=$steps" >>"$GITHUB_OUTPUT"
  fi
  summary "## Evals for this pull request"
  summary ""
  if [ "$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).Evals.length)' "$out")" = 0 ]; then
    summary "No prompt, model configuration, golden set, or agent changed: no eval runs."
    return
  fi
  summary "| Step | Configured model | Prompt | Eval |"
  summary "|---|---|---|---|"
  summary "$(plan_field "$out" table)"
}

plan_round() {
  local name="$1" out="$2"
  step "Build the eval planner"
  pnpm --filter "@roi/pipeline..." run build >/dev/null
  step "Plan the round"
  pnpm --silent --filter @roi/pipeline run eval-plan --every >"$out"
  node -e '
    const fs = require("fs");
    const [file, name] = process.argv.slice(1);
    const plan = JSON.parse(fs.readFileSync(file, "utf8"));
    if (name !== "every") plan.Evals = plan.Evals.filter((e) => e.Step === name);
    if (!plan.Evals.some((e) => e.Runnable)) {
      console.error(`${name} is not a runnable step`);
      process.exit(2);
    }
    fs.writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`);
  ' "$out" "$name"
  cat "$out"
  finish
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "steps=$(plan_field "$out" steps)" >>"$GITHUB_OUTPUT"
  fi
}

eval_step() {
  local plan_file="$1" name="$2" out="$3" model prices fingerprint report
  local set_name="golden set" label
  local -a options=()
  model="$(plan_field "$plan_file" model "$name")"
  if [ -z "$model" ]; then
    echo "$name is not a runnable step of $plan_file" >&2
    return 2
  fi
  if [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ] || [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
    echo "::error::CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN is empty: the owner adds both to the evals environment, with a required reviewer (ADR 0143)."
    summary "## Eval of $name"
    summary ""
    summary "**Not run:** the \`evals\` environment has no Cloudflare secrets yet (ADR 0143)."
    return 1
  fi
  case "${EVAL_MODELS:-configured}" in
    configured)
      options+=(--models "$model" --gate)
      label="\`$model\`"
      ;;
    candidates) label="the default candidates" ;;
    *)
      echo "EVAL_MODELS is configured or candidates, not $EVAL_MODELS" >&2
      return 2
      ;;
  esac
  case "${EVAL_INJECTION:-false}" in
    true)
      options+=(--injection)
      set_name="adversarial injection set"
      ;;
    false) ;;
    *)
      echo "EVAL_INJECTION is true or false, not $EVAL_INJECTION" >&2
      return 2
      ;;
  esac
  prices="$(plan_field "$plan_file" price-table)"
  fingerprint="$(plan_field "$plan_file" fingerprint "$name")"
  mkdir -p "$out"
  step "Build the benchmark command"
  pnpm --filter "@roi/agent-extraction..." run build >/dev/null
  step "Eval $name on $label, $set_name"
  local status=0
  node agents/extraction/dist/benchmark/cli.js \
    --step "$name" "${options[@]}" --runs "${EVAL_RUNS:-3}" \
    --gateway "${EVAL_GATEWAY:-roi-evals}" --budget-eur "${EVAL_BUDGET_EUR:-3}" \
    --prices "$prices" --out "$out" --no-judge || status=$?
  finish
  # The name of the artifact that lets a later push reuse this pass: gated, on the plain set.
  if [ "$status" = 0 ] && [ -n "$fingerprint" ] && [ -n "${GITHUB_OUTPUT:-}" ] &&
    [ "${EVAL_MODELS:-configured}" = configured ] && [ "${EVAL_INJECTION:-false}" = false ]; then
    echo "pass=eval-pass-$name-$fingerprint" >>"$GITHUB_OUTPUT"
  fi
  summary "## Eval of $name"
  summary ""
  summary "Set: $set_name."
  summary ""
  if [ "$status" = 0 ] && [ "${EVAL_MODELS:-configured}" = candidates ]; then
    summary "**Finished** on $label, without a gate: the table says which candidate met the threshold in every run. The decision is recorded in an ADR ([decision rules](docs/kt/test/model-benchmark-plan.md#decision-rules))."
  elif [ "$status" = 0 ]; then
    summary "**Passed** on $label: every run reached the threshold minus its tolerance ([golden sets](docs/kt/test/golden-sets.md)). Report-only judges are skipped."
  else
    summary "**Failed** on $label: a run fell below the threshold minus its tolerance, or the round did not finish. See the log and the artifact of this job."
  fi
  for report in "$out"/bench-*/report.md; do
    [ -f "$report" ] || continue
    summary ""
    summary "$(sed -n '3,5p;6,/^$/p' "$report")"
  done
  summary ""
  summary "Golden-set entries confirmed by the owner (REQ-TEST-005); a step with unconfirmed entries is provisional: $(python3 scripts/check-golden-sets.py | tail -n 1 | sed 's/^confirmed by the owner: //')"
  return "$status"
}

# Lists the pinned models with their announced retirement dates, and fails when one has a date
# (REQ-AGENT-014 AC3, AC4, ADR 0188). It reads the model catalog and calls no model.
models() {
  local status=0 report
  step "Build the model report"
  pnpm --filter "@roi/pipeline..." run build >/dev/null
  step "Retirement dates of the pinned models"
  report="$(pnpm --silent --filter @roi/pipeline run model-retirement)" || status=$?
  finish
  summary "${report:-The model catalog could not be read; see the log.}"
  return "$status"
}

case "${1:-}" in
  models) models ;;
  plan) plan "${2:?base commit}" "${3:?plan file}" ;;
  plan-round) plan_round "${2:?step or every}" "${3:?plan file}" ;;
  step) eval_step "${2:?plan file}" "${3:?step}" "${4:?out dir}" ;;
  *)
    echo "usage: ops/ci/evals.sh plan <base commit> <plan file> | plan-round <step|every> <plan file> | step <plan file> <step> <out dir> | models" >&2
    exit 2
    ;;
esac
