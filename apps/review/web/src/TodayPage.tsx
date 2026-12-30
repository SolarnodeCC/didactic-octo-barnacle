import type { ReviewCase, ReviewCasesResponse } from "@roi/models";
import { useCallback, useEffect, useState } from "react";

import { getCases } from "./api.js";
import { ReviewPanel } from "./ReviewPanel.js";
import { CASE_SOURCE_TEXT, tagLabel } from "./review-rules.js";
import { Link, navigate } from "./router.js";
import { stepLabel } from "./text.js";
import { ErrorNotice } from "./ui.js";

/** Why a case was picked and what the judge said; there is nothing to show before a verdict. */
function Reveal({ item }: { item: ReviewCase }) {
  const revealed = item.Revealed;
  if (revealed === null) return null;
  const judge = revealed.Judge;
  return (
    <p className="text-xs text-slate-600 dark:text-slate-300">
      Picked because: <strong>{CASE_SOURCE_TEXT[revealed.Source]}</strong>
      {judge && (
        <>
          {" "}
          · Judge: <strong>{judge.Verdict}</strong>
          {judge.Tags.length > 0 && ` (${judge.Tags.map(tagLabel).join(", ")})`}
          {judge.Reason && ` – ${judge.Reason}`}
        </>
      )}
    </p>
  );
}

/**
 * The daily review cases (REQ-REV-014): about five outputs, one verdict each. After a verdict the
 * page stays, shows why the case was picked and what the judge said, and offers the next case.
 */
export function TodayPage({ search }: { search: URLSearchParams }) {
  const day = search.get("day") ?? undefined;
  const position = search.get("i");
  const [cases, setCases] = useState<ReviewCasesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    getCases(day)
      .then(setCases)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [day]);
  useEffect(refresh, [refresh]);

  if (error) return <ErrorNotice message={error} />;
  if (!cases) return <p className="text-sm text-slate-500">Loading today’s cases…</p>;
  if (cases.Day === null || cases.Items.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">
        No cases yet. The pipeline picks them every afternoon, once the judge has read the day’s
        sample. Until then, review the{" "}
        <Link href="/sample" className="underline">
          daily sample
        </Link>
        .
      </div>
    );
  }

  const path = (i: number | null) => {
    const params = new URLSearchParams();
    if (day) params.set("day", day);
    if (i !== null) params.set("i", String(i));
    const query = params.toString();
    return query ? `/?${query}` : "/";
  };
  const count = cases.Items.length;
  const isOpen = (item: ReviewCase) => item.Revealed === null;
  const index =
    position !== null ? Math.min(Number(position) || 0, count - 1) : cases.Items.findIndex(isOpen);

  const progress = (
    <div className="flex flex-wrap items-center gap-3">
      <select
        aria-label="Day"
        className="rounded border border-slate-300 bg-white px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
        value={cases.Day}
        onChange={(e) => navigate(`/?day=${e.target.value}`)}
      >
        {cases.Days.map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
      </select>
      <span className="text-sm tabular-nums text-slate-600 dark:text-slate-300">
        {cases.Done} of {count} reviewed
      </span>
    </div>
  );

  const item = cases.Items[index];
  if (!item) {
    return (
      <section className="flex flex-col gap-4">
        {progress}
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-6 dark:border-emerald-800 dark:bg-emerald-950">
          <p className="text-lg font-semibold">
            All {count} cases reviewed for {cases.Day}.
          </p>
          <ul className="mt-3 space-y-3 text-sm">
            {cases.Items.map((done, i) => (
              <li key={done.TargetId}>
                <Link href={path(i)} className="hover:underline">
                  {stepLabel(done)}: {done.Title}
                </Link>
                <Reveal item={done} />
              </li>
            ))}
          </ul>
        </div>
      </section>
    );
  }

  const later = cases.Items.findIndex((other, i) => i > index && isOpen(other));
  const open = later !== -1 ? later : cases.Items.findIndex((o, i) => i !== index && isOpen(o));
  /** The next case without a verdict; after the last one, the summary of the day. */
  const next = () => {
    navigate(path(open === -1 ? null : open));
    refresh();
  };

  return (
    <ReviewPanel
      key={item.TargetId}
      id={item.PublicationId}
      focus={item.TargetId}
      header={
        <div className="flex flex-col gap-2">
          {progress}
          <p className="text-sm">
            Case {index + 1}: judge the <strong>{stepLabel(item)}</strong> output. The rest is
            context.
          </p>
          <Reveal item={item} />
        </div>
      }
      navigation={{
        PreviousLabel: "Previous case",
        NextLabel: open === -1 && !isOpen(item) ? "Finish" : "Next case",
        onPrevious: index > 0 ? () => navigate(path(index - 1)) : null,
        onNext: open === -1 && isOpen(item) ? null : next,
      }}
      onProgress={refresh}
      onComplete={() => navigate(path(index))}
    />
  );
}
