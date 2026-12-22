import { cookies } from "next/headers";
import { BRIEF_CONTENT_SECURITY_POLICY } from "../../../../lib/csp";
import { apiBinding } from "../../../../lib/env";
import { redirectToSignIn, requireUser } from "../../../../lib/server-session";

const ID = /^[A-Za-z0-9_-]{1,100}$/u;

/** The print-ready brief at the dashboard path of ADR 0025 and REQ-DASH-009. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  await requireUser();
  const { id } = await context.params;
  if (!ID.test(id)) return new Response("Not found", { status: 404 });
  const jar = await cookies();
  const cookie = jar
    .getAll()
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
  const response = await (
    await apiBinding()
  ).fetch(
    new Request(`https://api.internal/api/v1/opportunities/${encodeURIComponent(id)}/brief`, {
      headers: { Cookie: cookie, Accept: "text/html" },
    }),
  );
  if (response.status === 401) return redirectToSignIn();
  return new Response(response.body, {
    status: response.status,
    headers: {
      "Content-Type": response.headers.get("Content-Type") ?? "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        response.headers.get("Content-Security-Policy") ?? BRIEF_CONTENT_SECURITY_POLICY,
    },
  });
}
