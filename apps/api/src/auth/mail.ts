/**
 * Account emails (REQ-ACC-007): a plain-text part and a simple HTML part, no tracking pixels, and
 * the link written out in full. The token is in the link only; it is never logged.
 */

export type MailMessage = { To: string; Subject: string; Text: string; Html: string };

export interface Mailer {
  /** Sends the email and returns the provider's ID for it, if it gave one. */
  send(message: MailMessage): Promise<string | null>;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;");
}

function message(to: string, subject: string, lines: string[], link: string): MailMessage {
  const text = `${lines.join("\n\n")}\n\n${link}\n`;
  const html = `${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`;
  return { To: to, Subject: subject, Text: text, Html: html };
}

export function invitationMail(to: string, role: string, link: string): MailMessage {
  return message(
    to,
    "You are invited to Wispel",
    [
      `You are invited to Wispel with the role ${role}.`,
      "Open the link below and press Continue to create your account. The link works for 7 days.",
    ],
    link,
  );
}

export function signInMail(to: string, link: string): MailMessage {
  return message(
    to,
    "Your Wispel sign-in link",
    [
      "Open the link below and press Continue to sign in. The link works once, for 15 minutes.",
      "If you did not ask for it, you can ignore this email.",
    ],
    link,
  );
}

/** One Resend request may not hang the Worker (REQ-NFR-021 AC4). */
export const MAIL_TIMEOUT_MS = 15_000;

/** Sends through the Resend API (ADR 0011). The key is a secret and never logged. */
export function resendMailer(options: {
  ApiKey: string;
  From: string;
  Fetch: typeof fetch;
}): Mailer {
  return {
    async send(mail) {
      // One key for this send: a retry after a timeout cannot deliver the email twice.
      const idempotencyKey = crypto.randomUUID();
      const response = await options.Fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${options.ApiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          from: options.From,
          to: [mail.To],
          subject: mail.Subject,
          text: mail.Text,
          html: mail.Html,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`Resend refused the email with HTTP ${response.status}`);
      }
      const sent: unknown = await response.json().catch(() => null);
      return typeof sent === "object" &&
        sent !== null &&
        "id" in sent &&
        typeof sent.id === "string"
        ? sent.id
        : null;
    },
  };
}
