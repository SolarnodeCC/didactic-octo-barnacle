import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CreateAccountView } from "../../components/views";
import { currentSession } from "../../lib/server-session";

export const metadata: Metadata = { title: "Create your account" };

export default async function CreateAccountPage() {
  const session = await currentSession();
  if (session === null) redirect("/sign-in");
  if (session.Kind === "user") redirect("/");
  return <CreateAccountView email={session.Email} termsVersion={session.TermsVersion} />;
}
