import { OpportunityListResponseSchema, OpportunitySearchResponseSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OpportunitiesView } from "../../components/opportunity-views";
import { readFromPage } from "../../lib/data";
import { type SearchParams, apiListPath, isSearch, parseFilters } from "../../lib/list-query";
import { redirectToSignIn, requireUser } from "../../lib/server-session";

export const metadata: Metadata = { title: "Opportunities" };

export default async function OpportunitiesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const me = await requireUser();
  const filters = parseFilters(await searchParams);
  const path = apiListPath(filters);
  const read = isSearch(filters)
    ? await readFromPage(path, OpportunitySearchResponseSchema)
    : await readFromPage(path, OpportunityListResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  if (read.Kind !== "ok") return <OpportunitiesView me={me} filters={filters} result={read} />;
  return (
    <OpportunitiesView
      me={me}
      filters={filters}
      result={{ Kind: "ok", Items: read.Data.Items, Next: read.Data.NextCursor }}
    />
  );
}
