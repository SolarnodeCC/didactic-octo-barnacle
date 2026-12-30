import type {
  AgentName,
  ReviewInsightsResponse,
  ReviewStatsRow,
  ReviewTargetKind,
} from "@roi/models";
import { useEffect, useState } from "react";

import { EXPORT_PATH, getInsights, getStats } from "./api.js";
import { Link } from "./router.js";
import { AGENT_LABELS, percent } from "./text.js";
import { ErrorNotice } from "./ui.js";

const STEP = { triage: "Triage", candidate: "Extraction candidate" } as const;

/** The step of a row: the agent's name for agent output (REQ-REV-012). */
function stepName(row: { TargetKind: ReviewTargetKind; Agent: AgentName | null }): string {
  return row.TargetKind === "agent-output"
    ? AGENT_LABELS[row.Agent ?? "ResearchAnalyst"]
    : STEP[row.TargetKind];
}

const TH = "px-3 py-2";
const TABLE =
  "overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900";
const ROW = "border-b border-slate-100 last:border-0 dark:border-slate-800";

/**
 * Agreement per step and prompt version, the verdict export (REQ-REV-004), and the insights:
 * agreement over time per stratum and the error tags with examples (REQ-REV-010).
 */
export function StatsPage() {
  const [rows, setRows] = useState<ReviewStatsRow[] | null>(null);
  const [insights, setInsights] = useState<ReviewInsightsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getStats()
      .then((body) => setRows(body.Rows))
      .catch((e: unknown) => setError(String((e as Error).message)));
    getInsights()
      .then(setInsights)
      .catch((e: unknown) => setError(String((e as Error).message)));
  }, []);

  return (
    <section>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-slate-500">
          Current verdicts. Agreement is correct ÷ (correct + incorrect); unsure is left out.
        </p>
        <a
          href={EXPORT_PATH}
          download
          className="rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          Export verdicts (JSON lines)
        </a>
      </div>
      {error && <ErrorNotice message={error} />}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full text-left text-sm tabular-nums">
          <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800">
            <tr>
              <th className="px-3 py-2">Step</th>
              <th className="px-3 py-2">Prompt version</th>
              <th className="px-3 py-2 text-right">Correct</th>
              <th className="px-3 py-2 text-right">Incorrect</th>
              <th className="px-3 py-2 text-right">Unsure</th>
              <th className="px-3 py-2 text-right">Agreement</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((row) => (
              <tr
                key={`${row.TargetKind}:${row.Agent ?? ""}:${row.PromptVersion ?? ""}`}
                className="border-b border-slate-100 last:border-0 dark:border-slate-800"
              >
                <td className="px-3 py-2">{stepName(row)}</td>
                <td className="px-3 py-2">{row.PromptVersion ?? "rule"}</td>
                <td className="px-3 py-2 text-right">{row.Correct}</td>
                <td className="px-3 py-2 text-right">{row.Incorrect}</td>
                <td className="px-3 py-2 text-right">{row.Unsure}</td>
                <td className="px-3 py-2 text-right font-medium">{percent(row.Agreement)}</td>
              </tr>
            ))}
            {rows?.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-slate-500">
                  No verdicts yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <h2 className="mb-2 mt-8 text-base font-semibold">Agreement over time</h2>
      <p className="mb-2 text-sm text-slate-500">
        Per week of the verdict, step, prompt version, and the stratum that put the publication in
        the daily sample.
      </p>
      <div className={TABLE}>
        <table className="w-full text-left text-sm tabular-nums">
          <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800">
            <tr>
              <th className={TH}>Week of</th>
              <th className={TH}>Step</th>
              <th className={TH}>Prompt version</th>
              <th className={TH}>Stratum</th>
              <th className={`${TH} text-right`}>Correct</th>
              <th className={`${TH} text-right`}>Incorrect</th>
              <th className={`${TH} text-right`}>Unsure</th>
              <th className={`${TH} text-right`}>Agreement</th>
            </tr>
          </thead>
          <tbody>
            {insights?.Agreement.map((row) => (
              <tr
                key={`${row.Week}:${row.TargetKind}:${row.Agent ?? ""}:${row.PromptVersion ?? ""}:${row.Stratum ?? ""}`}
                className={ROW}
              >
                <td className={TH}>{row.Week}</td>
                <td className={TH}>{stepName(row)}</td>
                <td className={TH}>{row.PromptVersion ?? "rule"}</td>
                <td className={TH}>{row.Stratum ?? "not sampled"}</td>
                <td className={`${TH} text-right`}>{row.Correct}</td>
                <td className={`${TH} text-right`}>{row.Incorrect}</td>
                <td className={`${TH} text-right`}>{row.Unsure}</td>
                <td className={`${TH} text-right font-medium`}>{percent(row.Agreement)}</td>
              </tr>
            ))}
            {insights?.Agreement.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                  No verdicts yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <h2 className="mb-2 mt-8 text-base font-semibold">Error tags</h2>
      <p className="mb-2 text-sm text-slate-500">
        Tags of current verdicts per step and prompt version, with up to three publications each.
      </p>
      <div className={TABLE}>
        <table className="w-full text-left text-sm tabular-nums">
          <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800">
            <tr>
              <th className={TH}>Step</th>
              <th className={TH}>Prompt version</th>
              <th className={TH}>Tag</th>
              <th className={`${TH} text-right`}>Count</th>
              <th className={TH}>Examples</th>
            </tr>
          </thead>
          <tbody>
            {insights?.Tags.map((row) => (
              <tr
                key={`${row.TargetKind}:${row.Agent ?? ""}:${row.PromptVersion ?? ""}:${row.Tag}`}
                className={ROW}
              >
                <td className={TH}>{stepName(row)}</td>
                <td className={TH}>{row.PromptVersion ?? "rule"}</td>
                <td className={TH}>{row.Tag}</td>
                <td className={`${TH} text-right font-medium`}>{row.Count}</td>
                <td className={TH}>
                  <ul className="space-y-1">
                    {row.Examples.map((example) => (
                      <li key={example.PublicationId}>
                        <Link
                          href={`/p/${encodeURIComponent(example.PublicationId)}`}
                          className="text-blue-700 hover:underline dark:text-blue-400"
                        >
                          {example.Title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </td>
              </tr>
            ))}
            {insights?.Tags.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-slate-500">
                  No error tags yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
