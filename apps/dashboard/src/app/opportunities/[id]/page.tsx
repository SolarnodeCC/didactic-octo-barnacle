import { OpportunityDetailViewSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DetailProblemView, OpportunityDetailView } from "../../../components/opportunity-views";
import { readFromPage } from "../../../lib/data";
import { redirectToSignIn, requireUser } from "../../../lib/server-session";

export const metadata: Metadata = { title: "Opportunity" };

const ID = /^[A-Za-z0-9_-]{1,100}$/u;

export default async function OpportunityPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser();
  const { id } = await params;
  if (!ID.test(id)) notFound();
  const read = await readFromPage(
    `/api/v1/opportunities/${encodeURIComponent(id)}`,
    OpportunityDetailViewSchema,
  );
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "ok") return <OpportunityDetailView me={me} detail={read.Data} />;
  if (read.Kind === "error") return <DetailProblemView me={me} reference={read.Reference} />;
  notFound();
}
