import { EvidenceSchema } from "@roi/models";
import { z } from "zod";

import { readFullText } from "../extraction/extraction-consumer.js";
import { parseJsonWith } from "../parse-json.js";
import { type PipelineDeps } from "../queue/deps.js";
import { type JudgeTarget } from "./types.js";

/** The text behind an output, and the output itself, for the judge prompt. */
export type Material = { Source: string; Output: string };

/** The envelope fields the judge reads; it does not see the model that wrote the output. */
const EnvelopeSchema = z.object({
  Output: z.record(z.string(), z.unknown()),
  Evidence: z.array(EvidenceSchema),
});

type CandidateRow = {
  finding: string;
  evidence_quote: string;
  customer: string;
  customer_quote: string;
  why_now: string | null;
  why_now_quote: string | null;
  current_alternative: string | null;
  alternative_quote: string | null;
};

function candidateText(row: CandidateRow): string {
  const claim = (label: string, value: string | null, quote: string | null) =>
    value === null ? `${label}: none` : `${label}: ${value} (quote: "${quote ?? ""}")`;
  return [
    claim("Finding", row.finding, row.evidence_quote),
    claim("Customer", row.customer, row.customer_quote),
    claim("Why now", row.why_now, row.why_now_quote),
    claim("Current alternative", row.current_alternative, row.alternative_quote),
  ].join("\n");
}

function publicationText(title: string, abstract: string | null): string {
  return `Title: ${title}\n\nAbstract:\n${abstract ?? "none"}`;
}

/** Null when the target is gone or hidden since the sample was drawn. */
export async function loadMaterial(
  deps: Pick<PipelineDeps, "Db" | "Documents">,
  target: JudgeTarget,
  fullTextMaxChars: number,
): Promise<Material | null> {
  if (target.Kind === "triage") {
    const row = await deps.Db.prepare(
      `SELECT p.title, p.abstract, t.reason, t.signal_named_party AS NamedParty,
         t.signal_stated_harm AS StatedHarm, t.signal_trigger AS "Trigger",
         t.signal_existing_alternative AS ExistingAlternative, t.signal_adoptable AS Adoptable
       FROM triage_decision t JOIN publication p ON p.id = t.publication_id
       WHERE t.id = ? AND p.retracted = 0`,
    )
      .bind(target.Id)
      .first<{ title: string; abstract: string | null; reason: string | null }>();
    if (row === null) return null;
    const { title, abstract, reason, ...signals } = row;
    return {
      Source: publicationText(title, abstract),
      Output: [
        ...Object.entries(signals).map(
          ([name, value]) => `${name}: ${String(Number(value) === 1)}`,
        ),
        `Outcome: the publication ${reason === "low-score" ? "does not pass" : "passes"}`,
      ].join("\n"),
    };
  }

  if (target.Kind === "candidate") {
    const row = await deps.Db.prepare(
      `SELECT p.title, p.abstract, e.input_mode, c.finding, c.evidence_quote, c.customer,
         c.customer_quote, c.why_now, c.why_now_quote, c.current_alternative, c.alternative_quote
       FROM candidate c JOIN publication p ON p.id = c.publication_id
       JOIN extraction_result e ON e.id = c.extraction_result_id
       WHERE c.id = ? AND c.hidden_reason IS NULL AND p.retracted = 0`,
    )
      .bind(target.Id)
      .first<CandidateRow & { title: string; abstract: string | null; input_mode: string }>();
    if (row === null) return null;
    const text = publicationText(row.title, row.abstract);
    // The judge needs the text the quotes come from, or it would call them unsupported.
    const full =
      row.input_mode === "full-text" ? await readFullText(deps, target.PublicationId) : null;
    return {
      Source: full === null ? text : `${text}\n\nFull text:\n${full.slice(0, fullTextMaxChars)}`,
      Output: candidateText(row),
    };
  }

  const row = await deps.Db.prepare(
    `SELECT p.title, p.abstract, a.envelope_json, c.finding, c.evidence_quote, c.customer,
         c.customer_quote, c.why_now, c.why_now_quote, c.current_alternative, c.alternative_quote
     FROM agent_output a JOIN candidate c ON c.id = a.candidate_id
     JOIN publication p ON p.id = c.publication_id
     WHERE a.id = ? AND c.hidden_reason IS NULL AND p.retracted = 0`,
  )
    .bind(target.Id)
    .first<CandidateRow & { title: string; abstract: string | null; envelope_json: string }>();
  if (row === null) return null;
  const envelope = parseJsonWith(EnvelopeSchema, row.envelope_json, "agent_output.envelope_json");
  const evidence = envelope.Evidence.map(
    (item) => `- ${item.Field}: ${[item.Quote, item.Url, item.Note].filter(Boolean).join(" | ")}`,
  );
  return {
    Source: `${publicationText(row.title, row.abstract)}\n\nCandidate:\n${candidateText(row)}`,
    Output: [
      JSON.stringify(envelope.Output, null, 1),
      "",
      "Evidence of the output:",
      ...(evidence.length > 0 ? evidence : ["none"]),
    ].join("\n"),
  };
}
