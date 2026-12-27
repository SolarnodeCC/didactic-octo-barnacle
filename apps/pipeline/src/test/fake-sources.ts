import { type ArxivPage } from "../collectors/arxiv/client.js";
import { type ArxivEntry } from "../collectors/arxiv/types.js";
import { type OpenAlexPage } from "../collectors/openalex/client.js";
import { type OpenAlexWork } from "../collectors/openalex/types.js";
import { type PipelineDeps } from "../queue/deps.js";

type Sources = PipelineDeps["Sources"];

/** OpenAlex over a list of works: date filter, both sort orders, and an opaque cursor. */
export function openAlexFeed(works: () => OpenAlexWork[], pageSize: number) {
  return (request: Parameters<Sources["FetchOpenAlexPage"]>[0]): Promise<OpenAlexPage> => {
    const date = (work: OpenAlexWork) => work.publication_date ?? "";
    const order = request.OldestFirst ? 1 : -1;
    const matching = works()
      .filter((w) => date(w) >= request.FromDate && date(w) <= (request.ToDate ?? "9999"))
      .sort((a, b) => order * date(a).localeCompare(date(b)));
    const start = Number(request.Cursor?.replace("at-", "") ?? 0);
    const page = matching.slice(start, start + pageSize);
    const end = start + pageSize;
    return Promise.resolve({
      Works: page,
      NextCursor: end < matching.length ? `at-${end}` : null,
    });
  };
}

/** arXiv over a list of entries: submission filter, last update first, no offset from 10,000. */
export function arxivFeed(entries: () => ArxivEntry[]) {
  return (request: Parameters<Sources["FetchArxivPage"]>[0]): Promise<ArxivPage> => {
    if (request.Start >= 10_000) {
      return Promise.reject(new Error("arXiv answered HTTP 500"));
    }
    const submitted = (entry: ArxivEntry) => entry.published.slice(0, 10);
    const page = entries()
      .filter(
        (entry) =>
          submitted(entry) >= (request.SubmittedFrom ?? "") &&
          submitted(entry) <= (request.SubmittedTo ?? "9999"),
      )
      .sort((a, b) => b.updated.localeCompare(a.updated))
      .slice(request.Start, request.Start + request.MaxResults);
    return Promise.resolve({ Entries: page, OutOfScope: 0, Returned: page.length });
  };
}
