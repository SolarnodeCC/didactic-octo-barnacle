import type { GoldenCaseResponse, GoldenLabels, Industry } from "@roi/models";
import { useEffect, useState } from "react";

import { confirmGoldenCase, getGoldenCase, withdrawGoldenCase } from "./api.js";
import { SIGNAL_LABELS } from "./review-rules.js";
import { ErrorNotice, Field } from "./ui.js";

const INPUT =
  "mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-950";
const BUTTON =
  "rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";

/**
 * Confirms a fully reviewed publication for the golden sets (REQ-REV-016, ADR 0211). The page
 * shows every label that is confirmed; the weekly export puts it in a draft pull request.
 */
export function GoldenCasePanel({ publicationId, card }: { publicationId: string; card: string }) {
  const [view, setView] = useState<GoldenCaseResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stopped = false;
    getGoldenCase(publicationId)
      .then((body) => {
        if (!stopped) setView(body);
      })
      .catch((e: unknown) => {
        if (!stopped) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      stopped = true;
    };
  }, [publicationId]);

  const run = (action: () => Promise<GoldenCaseResponse>) => {
    setBusy(true);
    setError(null);
    action()
      .then(setView)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };

  const confirmed = view?.Confirmed ?? null;
  const open = confirmed === null || confirmed.Outdated;
  return (
    <section className={card} aria-label="Golden set">
      <h3 className="font-semibold">Golden set</h3>
      {error && <ErrorNotice message={error} />}
      {confirmed && (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          <p>
            {confirmed.Outdated
              ? "You changed a verdict after confirming. The case waits until you confirm it again."
              : `Confirmed on ${confirmed.At.slice(0, 10)}. It goes into a weekly draft pull request.`}
          </p>
          <button
            type="button"
            className={BUTTON}
            disabled={busy}
            onClick={() => run(() => withdrawGoldenCase(publicationId))}
          >
            Withdraw
          </button>
        </div>
      )}
      {view && open && !view.Draft && (
        <ul className="mt-2 list-disc pl-5 text-sm text-slate-500">
          {view.Problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      {open && view?.Draft && view.DraftHash && (
        <ConfirmForm
          key={view.DraftHash}
          draft={view.Draft}
          industries={view.Industries}
          busy={busy}
          onConfirm={(choices) =>
            run(() =>
              confirmGoldenCase(publicationId, { DraftHash: view.DraftHash ?? "", ...choices }),
            )
          }
        />
      )}
    </section>
  );
}

function ConfirmForm({
  draft,
  industries,
  busy,
  onConfirm,
}: {
  draft: GoldenLabels;
  industries: readonly Industry[];
  busy: boolean;
  onConfirm: (choices: Pick<GoldenLabels, "Basis" | "Reason"> & { Industry: Industry }) => void;
}) {
  const [industry, setIndustry] = useState(draft.Industry);
  const [basis, setBasis] = useState(draft.Basis);
  const [reason, setReason] = useState(draft.Reason);
  const needsReason = draft.Accepted && draft.Candidates.length === 0;

  return (
    <form
      className="mt-2 space-y-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (industry) onConfirm({ Industry: industry, Basis: basis, Reason: reason });
      }}
    >
      <p className="text-slate-500">
        Confirm that these labels are right. Expected decision:{" "}
        <strong>{draft.Accepted ? "accepted" : "rejected"}</strong>, with {draft.Candidates.length}{" "}
        expected candidate(s).
      </p>
      {draft.Candidates.map((candidate, i) => (
        <dl key={i} className="space-y-2 rounded border border-slate-200 p-2 dark:border-slate-800">
          <Field label="Finding">{candidate.Finding}</Field>
          <Field label="Evidence quote">{candidate.EvidenceQuote}</Field>
          <Field label="Customer">{`${candidate.Customer} (“${candidate.CustomerQuote}”)`}</Field>
          {candidate.WhyNow && (
            <Field label="Why now">{`${candidate.WhyNow} (“${candidate.WhyNowQuote}”)`}</Field>
          )}
          {candidate.CurrentAlternative && (
            <Field label="Current alternative">
              {`${candidate.CurrentAlternative} (“${candidate.AlternativeQuote}”)`}
            </Field>
          )}
        </dl>
      ))}
      <label className="block">
        Industry of the customer
        <select
          className={INPUT}
          required
          value={industry ?? ""}
          onChange={(e) =>
            setIndustry(industries.find((value) => value === e.target.value) ?? null)
          }
        >
          <option value="">Choose</option>
          {industries.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>
      {SIGNAL_LABELS.map(([key, label]) => (
        <label key={key} className="block">
          {label}: {draft.Signals[key] ? "yes, because the text says" : "no, because"}
          <input
            className={INPUT}
            required
            maxLength={500}
            value={basis[key]}
            onChange={(e) => setBasis({ ...basis, [key]: e.target.value })}
          />
        </label>
      ))}
      {needsReason && (
        <label className="block">
          Why this publication has no candidate
          <input
            className={INPUT}
            required
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      )}
      <button type="submit" className={BUTTON} disabled={busy}>
        Confirm for the golden set
      </button>
    </form>
  );
}
