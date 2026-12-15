import { TrendsResponseSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TrendsView } from "../../components/trends-view";
import { readFromPage } from "../../lib/data";
import { type SearchParams, apiTrendsPath, parseTrendsRange } from "../../lib/list-query";
import { redirectToSignIn, requireUser } from "../../lib/server-session";

export const metadata: Metadata = { title: "Trends" };

export default async function TrendsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const me = await requireUser();
  const range = parseTrendsRange(await searchParams);
  const read = await readFromPage(apiTrendsPath(range), TrendsResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  return (
    <TrendsView
      me={me}
      range={range}
      result={read.Kind === "ok" ? { Kind: "ok", Trends: read.Data } : read}
    />
  );
}
