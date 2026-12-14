import { HomeResponseSchema } from "@roi/models";
import { notFound } from "next/navigation";
import { HomeView } from "../components/home-view";
import { readFromPage } from "../lib/data";
import { redirectToSignIn, requireUser } from "../lib/server-session";

export default async function HomePage() {
  const me = await requireUser();
  const read = await readFromPage("/api/v1/home", HomeResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  return <HomeView me={me} result={read.Kind === "ok" ? { Kind: "ok", Home: read.Data } : read} />;
}
