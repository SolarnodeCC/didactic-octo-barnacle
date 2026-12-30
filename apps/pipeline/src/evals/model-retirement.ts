import { REFERENCE_EMBEDDING } from "@roi/vector-store";
import { z } from "zod";

import { MODEL_BACKED_STEPS } from "../candidate/agents/common.js";
import { type ProcessingConfig } from "../processing-config.js";

/**
 * The retirement report of the weekly eval run (REQ-AGENT-014 AC3, AC4, ADR 0188): every pinned
 * model with the retirement date its provider announced. It reads the Workers AI model catalog,
 * which names a planned date in the property `planned_deprecation_date`.
 */
const CatalogSchema = z.object({
  success: z.literal(true),
  result: z.array(
    z.object({
      name: z.string(),
      properties: z.array(z.object({ property_id: z.string(), value: z.unknown() })).default([]),
    }),
  ),
});

export type PinnedModel = { Model: string; Steps: string[] };

/** The exact models the pipeline calls, each once, with the steps that use it. */
export function pinnedModels(
  config: Pick<ProcessingConfig, "TriageModel" | "ExtractionModel" | "AgentModels" | "JudgeModel">,
): PinnedModel[] {
  const uses: Array<[string, string]> = [
    [config.TriageModel.Model, "triage"],
    [config.ExtractionModel.Model, "extraction"],
    [config.JudgeModel.Model, "judge"],
    ...MODEL_BACKED_STEPS.map((step): [string, string] => [config.AgentModels[step].Model, step]),
    [REFERENCE_EMBEDDING.Model, "embedding"],
  ];
  const models = new Map<string, string[]>();
  for (const [model, step] of uses) models.set(model, [...(models.get(model) ?? []), step]);
  return [...models].map(([Model, Steps]) => ({ Model, Steps }));
}

export type ModelStatus = PinnedModel &
  ({ State: "current" | "missing"; RetiresOn: null } | { State: "retiring"; RetiresOn: string });

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Looks each pinned model up in the catalog. A failed or malformed answer throws. */
export async function modelStatuses(
  models: readonly PinnedModel[],
  account: { Id: string; Token: string },
  fetcher: FetchLike = fetch,
): Promise<ModelStatus[]> {
  const statuses: ModelStatus[] = [];
  for (const model of models) {
    const name = model.Model.split("/").at(-1) ?? model.Model;
    const url = `https://api.cloudflare.com/client/v4/accounts/${account.Id}/ai/models/search?per_page=100&search=${encodeURIComponent(name)}`;
    const response = await fetcher(url, {
      headers: { Authorization: `Bearer ${account.Token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`the model catalog answered ${response.status}`);
    const catalog = CatalogSchema.safeParse(await response.json());
    if (!catalog.success) throw new Error("the model catalog has an unexpected shape");
    const found = catalog.data.result.find((entry) => entry.name === model.Model);
    const date = found?.properties.find((p) => p.property_id === "planned_deprecation_date")?.value;
    if (found === undefined) statuses.push({ ...model, State: "missing", RetiresOn: null });
    else if (date === undefined || date === null || date === "")
      statuses.push({ ...model, State: "current", RetiresOn: null });
    else statuses.push({ ...model, State: "retiring", RetiresOn: String(date) });
  }
  return statuses;
}

/** The report as Markdown, and whether a pinned model needs a replacement. */
export function retirementReport(statuses: readonly ModelStatus[]): {
  Text: string;
  Replace: boolean;
} {
  const cell = (status: ModelStatus) =>
    status.State === "retiring"
      ? `**${status.RetiresOn}**`
      : status.State === "missing"
        ? "**not in the catalog**"
        : "none announced";
  const replace = statuses.filter((status) => status.State !== "current");
  return {
    Text: [
      "## Pinned models",
      "",
      "| Model | Steps | Retires on |",
      "|---|---|---|",
      ...statuses.map((s) => `| \`${s.Model}\` | ${s.Steps.join(", ")} | ${cell(s)} |`),
      "",
      replace.length === 0
        ? "No provider has announced a retirement of a pinned model."
        : "Replace each model in bold before its date, through the evals of a pull request (REQ-AGENT-014).",
      "",
    ].join("\n"),
    Replace: replace.length > 0,
  };
}
