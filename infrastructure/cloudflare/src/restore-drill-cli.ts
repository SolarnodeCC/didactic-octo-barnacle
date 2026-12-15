#!/usr/bin/env node
import { writeFileSync } from "node:fs";

import { hasCloudflareCredentials } from "./bootstrap.js";
import {
  DRILL_PREFIX,
  createDrillPort,
  runRestoreDrill,
  type DrillPort,
  type DrillReport,
} from "./restore-drill.js";

export const DRILL_USAGE = "Usage: roi-restore-drill [--apply] [--json-out <file>]";
export const DRILL_NEEDS_CREDENTIALS =
  "The restore drill requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID with D1 edit rights (see docs/kt/operations.md).";

export type DrillArgs = { Apply: boolean; JsonOut?: string };

/** The parsed arguments, or null when they do not match the usage line. */
export function parseDrillArgs(args: readonly string[]): DrillArgs | null {
  let apply = false;
  let jsonOut: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--apply") {
      apply = true;
    } else if (args[i] === "--json-out" && args[i + 1]) {
      jsonOut = args[i + 1];
      i += 1;
    } else {
      return null;
    }
  }
  return { Apply: apply, ...(jsonOut ? { JsonOut: jsonOut } : {}) };
}

export const DRILL_PLAN = [
  `1. Create a scratch D1 database named ${DRILL_PREFIX}<UTC time>.`,
  "2. Write 100 rows, wait, and take a Time Travel bookmark.",
  "3. Delete half of the rows and write a new one.",
  "4. Restore the bookmark and time it against the 4-hour recovery time objective.",
  "5. Check that the 100 rows are back and the new row is gone.",
  "6. Delete the scratch database. No environment database is read or changed.",
];

export type DrillCliDeps = {
  Env: NodeJS.ProcessEnv;
  Log: (line: string) => void;
  Error: (line: string) => void;
  CreatePort?: (credentials: { AccountId: string; ApiToken: string }) => DrillPort;
  Run?: typeof runRestoreDrill;
  WriteFile?: (path: string, text: string) => void;
};

/** Returns the exit code: 0 when the drill passed or only the plan was printed, 1 when it failed, 2 on bad usage. */
export async function runDrillCli(args: readonly string[], deps: DrillCliDeps): Promise<number> {
  const parsed = parseDrillArgs(args);
  if (!parsed) {
    deps.Error(DRILL_USAGE);
    return 2;
  }
  if (!parsed.Apply) {
    deps.Log("Restore drill plan (run again with --apply to carry it out):");
    for (const line of DRILL_PLAN) deps.Log(line);
    return 0;
  }
  if (!hasCloudflareCredentials(deps.Env)) {
    deps.Error(DRILL_NEEDS_CREDENTIALS);
    return 1;
  }
  const port = (deps.CreatePort ?? createDrillPort)({
    AccountId: deps.Env.CLOUDFLARE_ACCOUNT_ID ?? "",
    ApiToken: deps.Env.CLOUDFLARE_API_TOKEN ?? "",
  });
  const report: DrillReport = await (deps.Run ?? runRestoreDrill)(port, {
    Now: () => new Date(),
    Sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  const text = JSON.stringify(report, null, 2);
  deps.Log(text);
  if (parsed.JsonOut) (deps.WriteFile ?? writeFileSync)(parsed.JsonOut, `${text}\n`);
  if (!report.Deleted) {
    deps.Error(
      `The scratch database ${report.Database} may still exist; delete it in the Cloudflare dashboard.`,
    );
  }
  return report.Passed ? 0 : 1;
}

if (process.argv[1]?.endsWith("restore-drill-cli.js")) {
  runDrillCli(process.argv.slice(2), {
    Env: process.env,
    Log: (line) => console.log(line),
    Error: (line) => console.error(line),
  })
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : "the restore drill failed");
      process.exitCode = 1;
    });
}
