import { useState } from "react";

import { getGoldenDraft, type GoldenDraftFile } from "./api.js";
import { ErrorNotice } from "./ui.js";

/**
 * Exports a fully reviewed publication as draft golden-set files (REQ-REV-011). The owner adds
 * them by a pull request; merging it is the confirmation (ADR 0072).
 */
export function GoldenDraftPanel({ publicationId, card }: { publicationId: string; card: string }) {
  const [triage, setTriage] = useState("");
  const [extraction, setExtraction] = useState("");
  const [files, setFiles] = useState<GoldenDraftFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input =
    "w-20 rounded border border-slate-300 bg-white px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-950";

  const draft = () => {
    setError(null);
    setFiles(null);
    getGoldenDraft(publicationId, triage, extraction)
      .then((body) => setFiles(body.Files))
      .catch((e: unknown) => setError(String((e as Error).message)));
  };

  return (
    <section className={card}>
      <h3 className="font-semibold">Golden-set draft</h3>
      <p className="mt-1 text-sm text-slate-500">
        Uses the corrected values and is checked like <code>check-golden-sets.py</code>. Give the
        next free entry numbers; the files go into a pull request for the owner to merge.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3 text-sm">
        <label>
          Triage entry
          <input
            className={`${input} ml-2`}
            inputMode="numeric"
            value={triage}
            onChange={(e) => setTriage(e.target.value)}
          />
        </label>
        <label>
          Extraction entry
          <input
            className={`${input} ml-2`}
            inputMode="numeric"
            value={extraction}
            onChange={(e) => setExtraction(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="rounded border border-slate-300 px-3 py-1.5 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          onClick={draft}
        >
          Draft entries
        </button>
      </div>
      {error && <ErrorNotice message={error} />}
      {files?.map((file) => (
        <div key={file.Path} className="mt-4">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <code className="break-all">{file.Path}</code>
            <button
              type="button"
              className="underline"
              onClick={() => void navigator.clipboard.writeText(file.Content)}
            >
              Copy
            </button>
          </div>
          <pre className="mt-1 max-h-64 overflow-auto rounded bg-slate-50 p-2 text-xs dark:bg-slate-950">
            {file.Content}
          </pre>
        </div>
      ))}
    </section>
  );
}
