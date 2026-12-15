import { ScoreModelsResponseSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ScoringView } from "../../../components/scoring-view";
import { readFromPage } from "../../../lib/data";
import { redirectToSignIn, requireUser } from "../../../lib/server-session";

export const metadata: Metadata = { title: "Score models" };

/** Admins only: the API answers 404 to other roles, and so does this page (REQ-ADM-003). */
export default async function ScoringPage() {
  const me = await requireUser();
  if (me.User.Role !== "admin") notFound();
  const read = await readFromPage("/admin/score-models", ScoreModelsResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  return (
    <ScoringView me={me} result={read.Kind === "ok" ? { Kind: "ok", Models: read.Data } : read} />
  );
}
