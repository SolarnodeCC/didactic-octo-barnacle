import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignInView } from "../../components/views";
import { safeNextPath } from "../../lib/next-path";
import { currentSession } from "../../lib/server-session";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? safeNextPath(params.next) : null;
  const session = await currentSession();
  if (session?.Kind === "user") redirect(next ?? "/");
  if (session?.Kind === "invited") redirect("/create-account");
  return <SignInView next={next} expired={params.expired === "1"} />;
}
