#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { parseJsonWith } from "@roi/models";
import { z } from "zod";

import { EXPORT_QUERY, describeGoldenExport, planGoldenExport } from "./golden-export.js";

/**
 * Writes the confirmed golden cases of staging into a checkout (REQ-REV-016, ADR 0211). Run by
 * `ops/ci/golden-cases.sh` from `apps/review`; it only reads the database.
 */

const USAGE = "Usage: golden-export-cli --root <repository> --body <file> [--limit <1-20>]";

const StatementsSchema = z.array(z.object({ results: z.array(z.unknown()).optional() }));

/** Wrangler may print warnings before the JSON array, whose first line is a lone `[`. */
export function parseRows(stdout: string): unknown[] {
  const start = /^\[\s*$/mu.exec(stdout)?.index ?? 0;
  const statements = parseJsonWith(StatementsSchema, stdout.slice(start), "the wrangler output");
  return statements.flatMap((statement) => statement.results ?? []);
}

function queryStaging(sql: string): string {
  const command = ["exec", "wrangler", "d1", "execute", "DB", "--env", "staging", "--remote"];
  return execFileSync("pnpm", [...command, "--json", "--command", sql], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    // Wrangler explains a failure on stdout or stderr; stderr goes to the job log.
    stdio: ["ignore", "pipe", "inherit"],
  });
}

/** Runs the export and returns the number of cases written. */
export function runGoldenExport(
  args: readonly string[],
  query: (sql: string) => string = queryStaging,
): number {
  const { values } = parseArgs({
    args: [...args],
    options: {
      root: { type: "string" },
      body: { type: "string" },
      limit: { type: "string", default: "5" },
    },
  });
  const limit = Number(values.limit);
  if (!values.root || !values.body || !Number.isInteger(limit) || limit < 1 || limit > 20) {
    throw new Error(USAGE);
  }
  const root = values.root;
  const names = (folder: string) => readdirSync(join(root, "agents/extraction/evals", folder));
  const plan = planGoldenExport(
    parseRows(query(EXPORT_QUERY)),
    { Fixtures: names("fixtures/arxiv"), Triage: names("triage"), Extraction: names("extraction") },
    limit,
  );
  for (const file of plan.Files) {
    // `wx`: an existing file is never overwritten.
    writeFileSync(join(root, file.Path), file.Content, { flag: "wx" });
  }
  if (plan.Entries.length > 0) writeFileSync(values.body, describeGoldenExport(plan));
  return plan.Entries.length;
}

if (process.argv[1]?.endsWith("golden-export-cli.js")) {
  try {
    console.log(`Golden cases written: ${runGoldenExport(process.argv.slice(2))}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
