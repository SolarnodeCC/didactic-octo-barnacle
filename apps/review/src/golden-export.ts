import { GoldenLabelsSchema, parseJsonWith } from "@roi/models";
import { z } from "zod";

import { confirmationProblems, renderGoldenFiles, type GoldenDraftFile } from "./golden-draft.js";

/**
 * The weekly export of confirmed golden cases (REQ-REV-016 AC3 to AC5, ADR 0211). It picks the
 * cases that are not in the repository yet, oldest confirmation first, and gives them the next
 * free entry numbers. It reads the database and never writes to it: a case whose fixture is in
 * the repository is done.
 */

/** A verdict that changed after the confirmation holds the case back until it is confirmed again. */
export const EXPORT_QUERY = `SELECT g.publication_id, g.labels_json, g.confirmed_at
FROM golden_case g JOIN publication p ON p.id = g.publication_id
WHERE p.retracted = 0 AND NOT EXISTS (SELECT 1 FROM output_review r
  WHERE r.publication_id = g.publication_id
    AND (r.created_at > g.confirmed_at OR r.withdrawn_at > g.confirmed_at))
ORDER BY g.confirmed_at, g.publication_id`;

const RowsSchema = z.array(
  z.object({
    publication_id: z.string(),
    labels_json: z.string(),
    confirmed_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T/u),
  }),
);

/** The file names already in `agents/extraction/evals`. */
export type GoldenFolder = {
  Fixtures: readonly string[];
  Triage: readonly string[];
  Extraction: readonly string[];
};

export type GoldenExport = {
  Files: GoldenDraftFile[];
  Entries: { ArxivId: string; Industry: string; Accepted: boolean; ConfirmedOn: string }[];
  /** Confirmed cases that wait for a later run. */
  Waiting: number;
};

/** The number after the highest one in use: numbers are not reused. */
function nextNumber(names: readonly string[]): number {
  const numbers = names.map((name) => Number(/-(\d+)\.yaml$/u.exec(name)?.[1] ?? 0));
  return Math.max(0, ...numbers) + 1;
}

export function planGoldenExport(
  rows: readonly unknown[],
  folder: GoldenFolder,
  limit: number,
): GoldenExport {
  const known = new Set(folder.Fixtures);
  const open = RowsSchema.parse(rows)
    .map((row) => ({
      ConfirmedOn: row.confirmed_at.slice(0, 10),
      Labels: parseJsonWith(GoldenLabelsSchema, row.labels_json, "golden_case.labels_json"),
    }))
    .filter(({ Labels }) => !known.has(`${Labels.ArxivId}.json`));

  let triage = nextNumber(folder.Triage);
  let extraction = nextNumber(folder.Extraction);
  const plan: GoldenExport = { Files: [], Entries: [], Waiting: Math.max(0, open.length - limit) };
  for (const { ConfirmedOn, Labels } of open.slice(0, limit)) {
    const problems = confirmationProblems(Labels);
    if (Labels.Industry === null || problems.length > 0) {
      throw new Error(`golden case ${Labels.ArxivId} is incomplete: ${problems.join("; ")}`);
    }
    plan.Files.push(
      ...renderGoldenFiles(Labels, {
        Triage: triage,
        Extraction: extraction,
        Notes: "Live output, corrected and confirmed by the owner in the review tool (ADR 0211).",
        ConfirmedOn,
      }),
    );
    plan.Entries.push({
      ArxivId: Labels.ArxivId,
      Industry: Labels.Industry,
      Accepted: Labels.Accepted,
      ConfirmedOn,
    });
    triage += 1;
    if (Labels.Accepted) extraction += 1;
  }
  return plan;
}

/** The pull request description. */
export function describeGoldenExport(plan: GoldenExport): string {
  return [
    "## Summary",
    "",
    `Adds ${plan.Entries.length} publication(s) from live output to the triage and extraction golden sets (REQ-REV-016, REQ-TEST-006, ADR 0211). The owner confirmed every label in the review tool on the date in the table, which is also \`confirmedOn\` in each entry.`,
    "",
    "| Publication | Industry | Triage | Confirmed on |",
    "|---|---|---|---|",
    ...plan.Entries.map(
      (entry) =>
        `| [${entry.ArxivId}](https://arxiv.org/abs/${entry.ArxivId}) | ${entry.Industry} | ${entry.Accepted ? "accepted" : "rejected"} | ${entry.ConfirmedOn} |`,
    ),
    "",
    "## How to test",
    "",
    "Mark the pull request ready and approve the eval run: it shows whether the current prompts get these cases right.",
    "",
    "## Notes",
    "",
    "- A case the current prompt gets wrong lowers the pass rate. Fix the prompt when a step falls below its threshold; never lower the threshold for it.",
    "- To drop a case, withdraw its confirmation in the review tool and close this pull request. The next weekly run makes a new one from the cases that remain.",
    `- ${plan.Waiting} confirmed case(s) wait for a later run.`,
    "",
  ].join("\n");
}
