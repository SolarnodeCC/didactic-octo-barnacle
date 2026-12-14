import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { readSession } from "./api";
import { apiBinding } from "./env";
import { type Me, type SignedInUser } from "./me";
import { PATH_HEADER, signInPath } from "./next-path";

/** The API's session cookie (apps/api/src/auth/cookies.ts); its value is never read here. */
const SESSION_COOKIE = "__Host-session";

/** The session of the current request, read from the API with the browser's cookies. */
export async function currentSession(): Promise<Me | null> {
  const jar = await cookies();
  const cookie = jar
    .getAll()
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
  return readSession(await apiBinding(), cookie);
}

/**
 * The signed-in user, or a redirect: to sign-in with the requested page when there is no
 * session, and to account creation for an invited person.
 */
export async function requireUser(): Promise<SignedInUser> {
  const session = await currentSession();
  if (session === null) {
    const expired = (await cookies()).has(SESSION_COOKIE);
    redirect(signInPath((await headers()).get(PATH_HEADER), expired));
  }
  if (session.Kind === "invited") redirect("/create-account");
  return session;
}

/** The session ended between two reads of the same request: back to sign-in (REQ-DASH-014 AC2). */
export async function redirectToSignIn(): Promise<never> {
  redirect(signInPath((await headers()).get(PATH_HEADER), true));
}
