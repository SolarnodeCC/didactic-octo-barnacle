import { type OpportunityListItem } from "@roi/models";
import { DECISION_LABEL, INDUSTRY_LABEL, REVIEW_LABEL, formatDate } from "../lib/labels";
import { ScoreBadge } from "./primitives";

/**
 * The ranked list (REQ-DASH-002, screens.md): score, band, title, startup name, industry,
 * publication date, review state, and decision. Titles and names are model or source text and
 * render as text (REQ-NFR-013).
 */
export function OpportunityTable({
  items,
  caption,
}: {
  items: (OpportunityListItem & { Similarity?: number })[];
  caption: string;
}) {
  // Search results carry their similarity, shown as text (REQ-DASH-015 AC1).
  const similarity = items.some((item) => item.Similarity !== undefined);
  return (
    <div className="overflow-x-auto rounded border border-line bg-white">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-line text-sm text-muted">
          <tr>
            {similarity ? (
              <th scope="col" className="px-3 py-2">
                Similarity
              </th>
            ) : null}
            <th scope="col" className="px-3 py-2">
              Score
            </th>
            <th scope="col" className="px-3 py-2">
              Opportunity
            </th>
            <th scope="col" className="px-3 py-2">
              Industry
            </th>
            <th scope="col" className="px-3 py-2">
              Published
            </th>
            <th scope="col" className="px-3 py-2">
              Review
            </th>
            <th scope="col" className="px-3 py-2">
              Decision
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.Id} className="border-b border-line align-top last:border-b-0">
              {similarity ? (
                <td className="px-3 py-3 text-sm whitespace-nowrap">
                  {item.Similarity === undefined ? "—" : item.Similarity.toFixed(2)}
                </td>
              ) : null}
              <td className="px-3 py-3">
                <ScoreBadge band={item.Band} score={item.Score} />
              </td>
              <td className="max-w-xl px-3 py-3">
                <a
                  href={`/opportunities/${encodeURIComponent(item.Id)}`}
                  className="break-anywhere font-semibold text-accent underline underline-offset-2"
                >
                  {item.StartupName ?? item.Title}
                </a>
                {item.StartupName === null ? null : (
                  <p className="break-anywhere mt-1 text-sm text-muted">{item.Title}</p>
                )}
                {item.ReviewState === "confirmed" ? (
                  <p className="mt-1">
                    <span className="inline-block rounded border border-line px-2 py-0.5 text-sm">
                      Validated
                    </span>
                  </p>
                ) : null}
              </td>
              <td className="px-3 py-3 text-sm">
                {item.Industries.map((industry) => INDUSTRY_LABEL[industry]).join(", ") || "—"}
              </td>
              <td className="px-3 py-3 text-sm whitespace-nowrap">
                {formatDate(item.Publication.PublishedAt)}
              </td>
              <td className="px-3 py-3 text-sm">{REVIEW_LABEL[item.ReviewState]}</td>
              <td className="px-3 py-3 text-sm">{DECISION_LABEL[item.DecisionStatus]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
