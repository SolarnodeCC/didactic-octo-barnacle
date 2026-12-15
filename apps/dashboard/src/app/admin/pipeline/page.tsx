import { PipelineHealthSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PipelineView } from "../../../components/pipeline-view";
import { readFromPage } from "../../../lib/data";
import { redirectToSignIn, requireUser } from "../../../lib/server-session";

export const metadata: Metadata = { title: "Pipeline health" };

/** Admins only: the API answers 404 to other roles, and so does this page (REQ-DASH-012 AC3). */
export default async function PipelinePage() {
  const me = await requireUser();
  if (me.User.Role !== "admin") notFound();
  const read = await readFromPage("/admin/pipeline", PipelineHealthSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  return (
    <PipelineView me={me} result={read.Kind === "ok" ? { Kind: "ok", Health: read.Data } : read} />
  );
}
