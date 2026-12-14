import {
  CALIBRATION_SET_SIZE_DEFAULT,
  type CalibrationItem,
  type CalibrationSetsResponse,
  type CalibrationSetView,
} from "@roi/models";
import type { CalibrationReport } from "@roi/scoring";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  calibrationDownload,
  drawCalibrationSet,
  finishCalibrationSet,
  getCalibrationReport,
  getCalibrationSet,
  listCalibrationSets,
  saveCalibrationOrder,
} from "./api.js";
import { displayRanks, moveItem, orderRequest, toggleTie } from "./calibration-order.js";
import { arxivUrl, doiUrl } from "./text.js";
import { ErrorNotice, ExternalLink } from "./ui.js";

const BUTTON =
  "rounded border border-slate-300 px-2 py-1 text-sm hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800";
const PRIMARY =
  "rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900";

type SaveState = "saved" | "saving" | "failed";

/**
 * The blind calibration ranking (REQ-SCORE-006, ADR 0152). While a set is open, the page shows
 * each opportunity's extraction and publication only, never a score; the report and the score
 * file appear once the owner has finished the ranking.
 */
export function CalibrationPage() {
  const [sets, setSets] = useState<CalibrationSetsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState(CALIBRATION_SET_SIZE_DEFAULT);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    listCalibrationSets()
      .then(setSets)
      .catch((e: unknown) => setError(String((e as Error).message)));
  }, []);
  useEffect(load, [load]);

  const open = sets?.Sets.find((set) => set.RankedOn === null) ?? null;
  const finished = sets?.Sets.filter((set) => set.RankedOn !== null) ?? [];

  const draw = () => {
    setBusy(true);
    drawCalibrationSet(size)
      .then(load)
      .catch((e: unknown) => setError(String((e as Error).message)))
      .finally(() => setBusy(false));
  };

  return (
    <section className="space-y-6">
      {error && <ErrorNotice message={error} />}
      {sets === null ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : open ? (
        <RankingEditor key={open.Id} id={open.Id} onFinished={load} />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="font-medium">Draw a calibration set</h2>
          <p className="mt-1 text-sm text-slate-500">
            {sets.Available} complete opportunities have a score under the active model. A set needs
            at least {CALIBRATION_SET_SIZE_DEFAULT} for the report to pass. You rank them without
            seeing any score.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <label className="text-sm" htmlFor="calibration-size">
              Size
            </label>
            <input
              id="calibration-size"
              type="number"
              min={1}
              max={200}
              value={size}
              onChange={(event) => setSize(Number(event.target.value))}
              className="w-20 rounded border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <button
              type="button"
              className={PRIMARY}
              disabled={busy || sets.Available === 0}
              onClick={draw}
            >
              Draw set
            </button>
          </div>
        </div>
      )}
      {finished.map((set) => (
        <FinishedSet key={set.Id} id={set.Id} rankedOn={set.RankedOn ?? ""} size={set.Size} />
      ))}
    </section>
  );
}

function RankingEditor({ id, onFinished }: { id: string; onFinished: () => void }) {
  const [view, setView] = useState<CalibrationSetView | null>(null);
  const [items, setItems] = useState<CalibrationItem[]>([]);
  const [save, setSave] = useState<SaveState>("saved");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getCalibrationSet(id)
      .then((body) => {
        setView(body);
        setItems(body.Items);
      })
      .catch((e: unknown) => setError(String((e as Error).message)));
  }, [id]);

  // One save at a time: a change made while a save runs is sent after it, so the server never
  // ends on an older order than the screen shows.
  const pending = useRef<CalibrationItem[] | null>(null);
  const saving = useRef(false);
  const flush = useCallback(() => {
    const next = pending.current;
    if (saving.current || next === null) {
      return;
    }
    pending.current = null;
    saving.current = true;
    saveCalibrationOrder(id, orderRequest(next))
      .then(() => {
        saving.current = false;
        if (pending.current === null) {
          setSave("saved");
        } else {
          flush();
        }
      })
      .catch((e: unknown) => {
        saving.current = false;
        setSave("failed");
        setError(String((e as Error).message));
      });
  }, [id]);

  const update = (next: CalibrationItem[]) => {
    setItems(next);
    setSave("saving");
    pending.current = next;
    flush();
  };

  const finish = () => {
    if (
      !window.confirm(
        "Finish the ranking? The order is locked, and the scores of this set become visible.",
      )
    ) {
      return;
    }
    finishCalibrationSet(id)
      .then(onFinished)
      .catch((e: unknown) => setError(String((e as Error).message)));
  };

  if (!view) {
    return error ? (
      <ErrorNotice message={error} />
    ) : (
      <p className="text-sm text-slate-500">Loading…</p>
    );
  }
  const ranks = displayRanks(items);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">Rank {items.length} opportunities, best first</h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Put first the opportunity you would pursue first. Tie an opportunity with the one above
            when you cannot tell them apart. Scores stay hidden until you finish. Every change is
            saved.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500" aria-live="polite">
            {save === "saving" ? "Saving…" : save === "failed" ? "Not saved" : "Saved"}
          </span>
          <button type="button" className={PRIMARY} disabled={save !== "saved"} onClick={finish}>
            Finish ranking
          </button>
        </div>
      </div>
      {error && <ErrorNotice message={error} />}
      <ol className="space-y-2">
        {items.map((item, index) => (
          <li
            key={item.OpportunityId}
            className="flex gap-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="w-10 shrink-0 text-center text-lg font-semibold tabular-nums">
              {ranks[index]}
            </div>
            <div className="min-w-0 flex-1 space-y-1 text-sm">
              <p className="font-medium">{item.Finding}</p>
              <p>
                <span className="text-slate-500">Customer: </span>
                {item.Customer}
              </p>
              {item.WhyNow && (
                <p>
                  <span className="text-slate-500">Why now: </span>
                  {item.WhyNow}
                </p>
              )}
              {item.CurrentAlternative && (
                <p>
                  <span className="text-slate-500">Current alternative: </span>
                  {item.CurrentAlternative}
                </p>
              )}
              <p className="text-xs text-slate-500">
                {item.PublicationTitle}
                {item.PublishedAt ? ` · ${item.PublishedAt.slice(0, 10)}` : ""}{" "}
                <ExternalLink href={doiUrl(item.Doi) ?? arxivUrl(item.ArxivId)}>
                  source
                </ExternalLink>
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <div className="flex gap-1">
                <button
                  type="button"
                  className={BUTTON}
                  disabled={index === 0}
                  aria-label={`Move ${item.Finding} up`}
                  onClick={() => update(moveItem(items, index, index - 1))}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className={BUTTON}
                  disabled={index === items.length - 1}
                  aria-label={`Move ${item.Finding} down`}
                  onClick={() => update(moveItem(items, index, index + 1))}
                >
                  ↓
                </button>
                <MoveTo
                  count={items.length}
                  label={item.Finding}
                  onMove={(position) => update(moveItem(items, index, position - 1))}
                />
              </div>
              <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={item.TiedWithPrevious}
                  disabled={index === 0}
                  onChange={() => update(toggleTie(items, index))}
                />
                Tie with above
              </label>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function MoveTo({
  count,
  label,
  onMove,
}: {
  count: number;
  label: string;
  onMove: (position: number) => void;
}) {
  const [value, setValue] = useState("");
  const position = Number(value);
  const valid = Number.isInteger(position) && position >= 1 && position <= count;
  return (
    <form
      className="flex gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) {
          onMove(position);
          setValue("");
        }
      }}
    >
      <input
        type="number"
        min={1}
        max={count}
        value={value}
        placeholder="#"
        aria-label={`Position for ${label}`}
        onChange={(event) => setValue(event.target.value)}
        className="w-14 rounded border border-slate-300 px-1 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
      />
      <button type="submit" className={BUTTON} disabled={!valid}>
        Move
      </button>
    </form>
  );
}

function FinishedSet({ id, rankedOn, size }: { id: string; rankedOn: string; size: number }) {
  const [report, setReport] = useState<CalibrationReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getCalibrationReport(id)
      .then(setReport)
      .catch((e: unknown) => setError(String((e as Error).message)));
  }, [id]);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">
          Set ranked on {rankedOn} · {size} opportunities
        </h2>
        <div className="flex gap-2">
          <a href={calibrationDownload(id, "set-file")} download className={BUTTON}>
            Set file
          </a>
          <a href={calibrationDownload(id, "scores")} download className={BUTTON}>
            Score file
          </a>
        </div>
      </div>
      {error && <ErrorNotice message={error} />}
      {report && (
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs uppercase text-slate-500">Model</dt>
            <dd>{report.ModelVersion}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-slate-500">Scored</dt>
            <dd className="tabular-nums">
              {report.N}
              {report.Unscored.length > 0 ? ` (${report.Unscored.length} unscored)` : ""}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-slate-500">Spearman</dt>
            <dd className="tabular-nums">
              {report.Rho === null ? "undefined" : report.Rho.toFixed(3)}
              {report.Interval
                ? ` (95 %: ${report.Interval.Lower.toFixed(2)} to ${report.Interval.Upper.toFixed(2)})`
                : ""}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-slate-500">Bands</dt>
            <dd className="tabular-nums">
              Low {report.BandDistribution.Low} · Medium {report.BandDistribution.Medium} · High{" "}
              {report.BandDistribution.High} · Exceptional {report.BandDistribution.Exceptional}
            </dd>
          </div>
          <div className="col-span-full">
            <dt className="text-xs uppercase text-slate-500">Result</dt>
            <dd>{report.Passes ? "Passes" : `Does not pass: ${report.Failures.join("; ")}`}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}
