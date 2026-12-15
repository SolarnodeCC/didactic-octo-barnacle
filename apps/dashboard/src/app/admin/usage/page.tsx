import { UsageResponseSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UsageView } from "../../../components/usage-view";
import { readFromPage } from "../../../lib/data";
import { type SearchParams, apiUsagePath, parseUsageRange } from "../../../lib/list-query";
import { redirectToSignIn, requireUser } from "../../../lib/server-session";

export const metadata: Metadata = { title: "Usage and cost" };

/** Admins only: the API answers 404 to other roles, and so does this page (REQ-DASH-008 AC5). */
export default async function UsagePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const me = await requireUser();
  if (me.User.Role !== "admin") notFound();
  const range = parseUsageRange(await searchParams);
  const read = await readFromPage(apiUsagePath(range), UsageResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  return (
    <UsageView
      me={me}
      range={range}
      result={read.Kind === "ok" ? { Kind: "ok", Usage: read.Data } : read}
    />
  );
}
