import { MatrixResponseSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MatrixView } from "../../components/matrix-view";
import { readFromPage } from "../../lib/data";
import { type SearchParams, apiMatrixPath, parseFilters } from "../../lib/list-query";
import { redirectToSignIn, requireUser } from "../../lib/server-session";

export const metadata: Metadata = { title: "Priority matrix" };

export default async function MatrixPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const me = await requireUser();
  const filters = {
    ...parseFilters(await searchParams),
    Query: null,
    QueryInvalid: false,
    Cursor: null,
  };
  const read = await readFromPage(apiMatrixPath(filters), MatrixResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  return (
    <MatrixView
      me={me}
      filters={filters}
      result={read.Kind === "ok" ? { Kind: "ok", Matrix: read.Data } : read}
    />
  );
}
