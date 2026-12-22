#!/usr/bin/env node
import { DEFAULT_PROCESSING_CONFIG } from "../processing-config.js";

import { modelStatuses, pinnedModels, retirementReport } from "./model-retirement.js";

/**
 * `pnpm --filter @roi/pipeline model-retirement` (REQ-AGENT-014 AC3, AC4, ADR 0188): prints the
 * pinned models with their announced retirement dates and exits 1 when one has a date or left the
 * catalog. It reads CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN and calls no model.
 */
async function main(): Promise<void> {
  const id = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
  const token = process.env.CLOUDFLARE_API_TOKEN ?? "";
  if (id === "" || token === "") {
    console.error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.");
    process.exitCode = 2;
    return;
  }
  const statuses = await modelStatuses(pinnedModels(DEFAULT_PROCESSING_CONFIG), {
    Id: id,
    Token: token,
  });
  const report = retirementReport(statuses);
  console.log(report.Text);
  if (report.Replace) process.exitCode = 1;
}

await main();
