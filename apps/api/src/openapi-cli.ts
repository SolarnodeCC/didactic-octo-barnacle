#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";

import { openApiText } from "./openapi.js";

/**
 * `pnpm --filter @roi/api openapi` writes `openapi.json`; with `--check` it exits 1 when the
 * committed file differs from the schemas (REQ-API-005 AC4).
 */
function readOrEmpty(read: (path: string) => string, path: string): string {
  try {
    return read(path);
  } catch {
    return "";
  }
}

export function runOpenApiCli(
  args: readonly string[],
  deps: {
    Read: (path: string) => string;
    Write: (path: string, text: string) => void;
    Log: (line: string) => void;
  },
  path = "openapi.json",
): number {
  const text = openApiText();
  if (args.includes("--check")) {
    if (readOrEmpty(deps.Read, path) === text) return 0;
    deps.Log(`${path} is out of date; run pnpm --filter @roi/api openapi and commit it.`);
    return 1;
  }
  deps.Write(path, text);
  deps.Log(`wrote ${path}`);
  return 0;
}

if (process.argv[1]?.endsWith("openapi-cli.js")) {
  process.exitCode = runOpenApiCli(process.argv.slice(2), {
    Read: (file) => readFileSync(file, "utf8"),
    Write: (file, text) => writeFileSync(file, text),
    Log: (line) => console.log(line),
  });
}
