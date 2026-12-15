import { type AuthDeps } from "./deps.js";
import { fail, iso, json } from "./http.js";
import { OrgScope } from "./scoped.js";
import { constantTimeEqual } from "./tokens.js";

/**
 * `POST /auth/webhooks/resend` (REQ-ACC-007 AC3, ADR 0154): Resend reports a bounce or a complaint,
 * and the invitation whose email it was records it, so an administrator sees that the invitation
 * was not delivered. Resend signs each delivery the Svix way: an HMAC-SHA256 over
 * `id.timestamp.body` with the endpoint's secret. A delivery with a bad signature, a timestamp
 * outside five minutes, or an ID already handled changes nothing.
 */

export const WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;
const WEBHOOK_BODY_LIMIT = 64 * 1024;
const ENCODER = new TextEncoder();

/** The event types that mean the email did not reach the person, and what they record. */
const DELIVERY_STATE: Readonly<Record<string, "bounced" | "complained">> = {
  "email.bounced": "bounced",
  "email.complained": "complained",
};

function decodeBase64(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** True when one of the `v1,` signatures in the header signs `id.timestamp.body` with the secret. */
export async function verifyWebhookSignature(
  secret: string,
  id: string,
  timestamp: string,
  body: string,
  signatureHeader: string,
): Promise<boolean> {
  const key = decodeBase64(secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret);
  if (key === null || key.length === 0) return false;
  const hmac = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const expected = encodeBase64(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", hmac, ENCODER.encode(`${id}.${timestamp}.${body}`)),
    ),
  );
  return signatureHeader
    .split(" ")
    .some((entry) => entry.startsWith("v1,") && constantTimeEqual(entry.slice(3), expected));
}

/** The type and the Resend email ID of a webhook body, or null when it has neither. */
function readEvent(body: string): { Type: string; EmailId: string | null } | null {
  try {
    const event: unknown = JSON.parse(body);
    if (typeof event !== "object" || event === null || !("type" in event)) return null;
    if (typeof event.type !== "string") return null;
    const data = "data" in event ? event.data : null;
    const emailId =
      typeof data === "object" &&
      data !== null &&
      "email_id" in data &&
      typeof data.email_id === "string"
        ? data.email_id
        : null;
    return { Type: event.type, EmailId: emailId };
  } catch {
    return null;
  }
}

export async function handleResendWebhook(request: Request, deps: AuthDeps): Promise<Response> {
  if (deps.WebhookSecret === null) return fail("not_found", "no such route");
  const body = await request.text();
  if (body.length > WEBHOOK_BODY_LIMIT) return fail("validation_error", "the body is too large");
  const id = request.headers.get("svix-id") ?? "";
  const timestamp = request.headers.get("svix-timestamp") ?? "";
  const signature = request.headers.get("svix-signature") ?? "";
  const sentAt = Number(timestamp) * 1000;
  const fresh = Number.isFinite(sentAt) && Math.abs(deps.Now() - sentAt) <= WEBHOOK_TOLERANCE_MS;
  if (
    id === "" ||
    id.length > 200 ||
    !fresh ||
    !(await verifyWebhookSignature(deps.WebhookSecret, id, timestamp, body, signature))
  ) {
    deps.Log("auth.webhook_refused", { Reason: fresh ? "signature" : "timestamp" });
    return fail("unauthorized", "the webhook signature is not valid");
  }
  const event = readEvent(body);
  if (event === null) return fail("validation_error", "the body is not a Resend event");

  // A delivery already handled is acknowledged and changes nothing (replay protection).
  const first = await deps.Db.prepare(
    "INSERT INTO account_webhook_event (id, type, received_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING RETURNING id",
  )
    .bind(id, event.Type.slice(0, 100), iso(deps.Now()))
    .first<{ id: string }>();
  const state = DELIVERY_STATE[event.Type];
  if (first === null || state === undefined || event.EmailId === null) {
    return json({ Received: true });
  }

  // The provider's email ID is how the invitation, and so its organization, is found.
  const invitation = await deps.Db.prepare(
    "SELECT id, organization_id FROM invitation WHERE delivery_email_id = ?",
  )
    .bind(event.EmailId)
    .first<{ id: string; organization_id: string }>();
  if (invitation !== null) {
    const scope = new OrgScope(deps.Db, invitation.organization_id);
    await scope.run(
      "UPDATE invitation SET delivery_state = ? WHERE organization_id = :org AND id = ?",
      state,
      invitation.id,
    );
    deps.Log("auth.invitation_not_delivered", { State: state });
  }
  return json({ Received: true });
}
