import type { ReviewAgentOutput } from "@roi/models";
import { type ReactNode } from "react";

import { AGENT_LABELS, CORRECTED_MAX, fieldLabel } from "./text.js";
import { ExternalLink, Field } from "./ui.js";

/** A stored value as text nodes only, whatever its shape (REQ-REV-002 AC5, REQ-NFR-013). */
function OutputValue({ value }: { value: unknown }): ReactNode {
  if (value === null || value === undefined) return "–";
  if (Array.isArray(value)) {
    return value.length === 0 ? (
      "none"
    ) : (
      <ul className="list-disc space-y-1 pl-4">
        {value.map((item, i) => (
          <li key={i}>
            <OutputValue value={item} />
          </li>
        ))}
      </ul>
    );
  }
  if (typeof value === "object") {
    return (
      <dl className="space-y-0.5">
        {Object.entries(value).map(([name, item]) => (
          <div
            key={name}
            className={typeof item === "object" && item !== null ? "" : "flex flex-wrap gap-x-1.5"}
          >
            <dt className="text-slate-500">{fieldLabel(name)}:</dt>
            <dd className={typeof item === "object" && item !== null ? "pl-3" : ""}>
              <OutputValue value={item} />
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** One agent output with its evidence, and what it should have been (REQ-REV-012). */
export function AgentOutputCard({
  output,
  candidateNumber,
  card,
  corrected,
  onSelect,
  onCorrected,
  onCorrectedBlur,
  children,
}: {
  output: ReviewAgentOutput;
  candidateNumber: number;
  card: string;
  corrected: string;
  onSelect: () => void;
  onCorrected: (value: string) => void;
  onCorrectedBlur: () => void;
  children: ReactNode;
}) {
  return (
    <section className={`${card} ml-4`} onClick={onSelect}>
      <h3 className="font-semibold">
        {AGENT_LABELS[output.Agent]}{" "}
        <span className="text-xs font-normal text-slate-500">
          candidate {candidateNumber} · {output.PromptVersion} · {output.Model} · optional
        </span>
      </h3>
      <dl className="mt-3 grid gap-3">
        {Object.entries(output.Output).map(([name, value]) => (
          <Field key={name} label={fieldLabel(name)}>
            <OutputValue value={value} />
          </Field>
        ))}
      </dl>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-slate-500">
          Evidence ({output.Evidence.length})
        </summary>
        <ul className="mt-2 space-y-2">
          {output.Evidence.map((item, i) => (
            <li key={i}>
              <span className="text-slate-500">
                {item.Field}, {item.Kind}
              </span>
              {item.Quote && <span className="block">“{item.Quote}”</span>}
              {item.Note && <span className="block">{item.Note}</span>}
              {item.PublicationId && (
                <span className="block text-xs text-slate-500">{item.PublicationId}</span>
              )}
              <ExternalLink href={item.Url}>{item.Url}</ExternalLink>
            </li>
          ))}
        </ul>
      </details>
      {children}
      <label className="mt-2 block text-xs text-slate-500" onClick={(e) => e.stopPropagation()}>
        What it should be ({corrected.length}/{CORRECTED_MAX}), kept next to the original
        <textarea
          className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-950"
          rows={2}
          maxLength={CORRECTED_MAX}
          value={corrected}
          onChange={(e) => onCorrected(e.target.value)}
          onBlur={onCorrectedBlur}
        />
      </label>
    </section>
  );
}
