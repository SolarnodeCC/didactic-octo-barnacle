#!/usr/bin/env node
import { readFileSync } from "node:fs";

import { DEFAULT_PROCESSING_CONFIG } from "../processing-config.js";

import { planEvals } from "./eval-plan.js";

/**
 * `pnpm --filter @roi/pipeline eval-plan <file of changed paths>` (REQ-TEST-004 AC1, ADR 0143):
 * prints, as JSON, the evals a pull request needs: each affected step with its configured model
 * and prompt version. The paths are one per line, relative to the repository root, as
 * `git diff --name-only` writes them. It reads no credential and calls no service.
 */
function main(): void {
  const file = process.argv[2];
  if (file === undefined || process.argv.length > 3) {
    console.error("Usage: pnpm --filter @roi/pipeline eval-plan <file of changed paths>");
    process.exit(2);
  }
  const paths = readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const config = DEFAULT_PROCESSING_CONFIG;
  const plan = {
    // The price table of `model.price_table_version`, for the cost of the round (REQ-NFR-011).
    PriceTable: `infrastructure/cloudflare/prices/${config.PriceTableVersion}.json`,
    Evals: planEvals(paths, config),
  };
  console.log(JSON.stringify(plan, null, 2));
}

main();
