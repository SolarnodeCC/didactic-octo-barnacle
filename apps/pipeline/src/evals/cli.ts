#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { DEFAULT_PROCESSING_CONFIG } from "../processing-config.js";

import { loadBaseModels } from "./base-models.js";
import {
  EVAL_STEPS,
  affectedEvalSteps,
  changedModelSteps,
  evalFingerprint,
  planEvals,
  type EvalStep,
} from "./eval-plan.js";

const USAGE =
  "Usage: pnpm --filter @roi/pipeline eval-plan (<file of changed paths> [--base-models <file>] | --every) [--tree <file>]";

function lines(file: string): string[] {
  return readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/**
 * `eval-plan` (REQ-TEST-004 AC1, ADR 0143, ADR 0204): prints, as JSON, the evals a pull request
 * needs: each affected step with its configured model and prompt version. The paths are one per
 * line, relative to the repository root, as `git diff --name-only` writes them. `--base-models`
 * is the base commit's `model-config.ts`; without it, a change of that file affects every step.
 * `--tree` is the output of `git ls-tree -r HEAD`, for the fingerprint of each eval. `--every`
 * plans every step. It reads no credential and calls no service.
 */
async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "base-models": { type: "string" },
      tree: { type: "string" },
      every: { type: "boolean", default: false },
    },
  });
  const file = positionals[0];
  if (positionals.length !== (values.every ? 0 : 1)) {
    console.error(USAGE);
    process.exit(2);
  }
  const config = DEFAULT_PROCESSING_CONFIG;
  let steps: readonly EvalStep[] = EVAL_STEPS;
  if (file !== undefined) {
    const baseFile = values["base-models"];
    const base = baseFile === undefined ? null : await loadBaseModels(baseFile);
    steps = affectedEvalSteps(
      lines(file),
      base === null ? EVAL_STEPS : changedModelSteps(base, config),
    );
  }
  const tree = values.tree === undefined ? null : lines(values.tree);
  const plan = {
    // The price table of `model.price_table_version`, for the cost of the round (REQ-NFR-011).
    PriceTable: `infrastructure/cloudflare/prices/${config.PriceTableVersion}.json`,
    Evals: planEvals(steps, config).map((planned) => ({
      ...planned,
      Fingerprint: tree === null ? null : evalFingerprint(planned.Step, tree, config),
    })),
  };
  console.log(JSON.stringify(plan, null, 2));
}

await main();
