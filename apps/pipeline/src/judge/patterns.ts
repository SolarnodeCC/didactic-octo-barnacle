import { notify } from "../alerts/notify.js";
import { type PipelineDeps } from "../queue/deps.js";
import { JUDGE_FROM } from "./sample.js";

/** Settings of the error patterns (REQ-REV-015, ADR 0210). */
export type PatternSettings = {
  /** `pattern.min_verdicts`: publications with the same error before it is reported. */
  MinVerdicts: number;
  /** `pattern.window_days`: how old a verdict may be. */
  WindowDays: number;
  /** Origin of the review tool, for the links in the issue. */
  ReviewOrigin: string;
};

const MAX_LINKS = 5;
const CHECK_UNTIL = "13:30";
/** Ten years: a pattern is reported once. A new prompt version has another key. */
const ONCE = 3650;

export type ErrorPattern = {
  /** The agent, `triage`, or `candidate`. */
  Step: string;
  Tag: string;
  PromptVersion: string;
  /** The publications it was found on, newest verdict first. */
  Publications: string[];
};

/**
 * Errors the owner found repeatedly: current `incorrect` verdicts of the last days with the same
 * step, tag, and prompt version, on enough different publications. Only the owner's verdicts are
 * read, never those of the live judge.
 */
export async function findPatterns(
  deps: Pick<PipelineDeps, "Db" | "Now">,
  settings: PatternSettings,
): Promise<ErrorPattern[]> {
  const since = new Date(Date.parse(deps.Now()) - settings.WindowDays * 86_400_000).toISOString();
  const { results } = await deps.Db.prepare(
    `WITH current_verdict AS (
       SELECT target_kind AS step, publication_id, verdict, tags_json, prompt_version, created_at
       FROM output_review WHERE rowid IN (
         SELECT MAX(rowid) FROM output_review WHERE withdrawn_at IS NULL
         GROUP BY target_kind, target_id)
       UNION ALL
       SELECT agent, publication_id, verdict, tags_json, prompt_version, created_at
       FROM agent_output_review WHERE rowid IN (
         SELECT MAX(rowid) FROM agent_output_review WHERE withdrawn_at IS NULL
         GROUP BY agent_output_id)
     )
     SELECT v.step, t.value AS tag, COALESCE(v.prompt_version, 'unversioned') AS version,
       v.publication_id, MAX(v.created_at) AS newest
     FROM current_verdict v JOIN json_each(v.tags_json) t
     WHERE v.verdict = 'incorrect' AND v.created_at >= ?
     GROUP BY v.step, t.value, version, v.publication_id
     ORDER BY v.step, t.value, version, newest DESC, v.publication_id`,
  )
    .bind(since)
    .all<{ step: string; tag: string; version: string; publication_id: string }>();

  const patterns = new Map<string, ErrorPattern>();
  for (const row of results) {
    const key = JSON.stringify([row.step, row.tag, row.version]);
    const pattern = patterns.get(key) ?? {
      Step: row.step,
      Tag: row.tag,
      PromptVersion: row.version,
      Publications: [],
    };
    pattern.Publications.push(row.publication_id);
    patterns.set(key, pattern);
  }
  return [...patterns.values()].filter(
    (pattern) => pattern.Publications.length >= settings.MinVerdicts,
  );
}

/**
 * Reports each pattern once, on the first recovery trigger after 13:00 UTC (REQ-REV-015). The
 * issue holds counts, IDs, and links: no title, note, or correction (REQ-NFR-019 AC4).
 */
export async function reportPatterns(deps: PipelineDeps): Promise<void> {
  const settings = deps.Patterns;
  const time = deps.Now().slice(11, 16);
  if (!settings || time < JUDGE_FROM || time >= CHECK_UNTIL) return;
  for (const pattern of await findPatterns(deps, settings)) {
    await notify(deps, {
      Type: "quality-pattern",
      Source: `${pattern.Step} ${pattern.Tag} ${pattern.PromptVersion}`,
      Summary: `The owner found this error on ${pattern.Publications.length} publications in ${settings.WindowDays} days. Change the prompt, and let the evals test it (ADR 0210).`,
      Links: pattern.Publications.slice(0, MAX_LINKS).map(
        (id) => `${settings.ReviewOrigin}/p/${encodeURIComponent(id)}`,
      ),
      QuietDays: ONCE,
    });
  }
}
