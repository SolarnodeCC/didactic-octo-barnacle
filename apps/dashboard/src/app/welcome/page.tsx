import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CreateAccountView } from "../../components/views";
import { currentSession } from "../../lib/server-session";

export const metadata: Metadata = { title: "Create your account" };

/** The create-account screen of the inventory (screens.md, REQ-ACC-003). */
export default async function WelcomePage() {
  const session = await currentSession();
  if (session === null) redirect("/sign-in");
  if (session.Kind === "user") redirect("/");
  return <CreateAccountView email={session.Email} termsVersion={session.TermsVersion} />;
}
