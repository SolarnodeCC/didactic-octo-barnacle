"use client";

import { type FormEvent, useEffect, useState } from "react";
import { callApi } from "../lib/client-api";

const RESEND_AFTER_MS = 60_000;

/** Check your email (screens.md): the same text for every address; resend after 60 seconds. */
export function SignInSentPanel() {
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), RESEND_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);

  async function resend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get("email");
    if (typeof email !== "string" || email === "") return;
    setBusy(true);
    const result = await callApi("/auth/sign-in", "POST", { Email: email });
    setBusy(false);
    setMessage(
      result.Ok
        ? "If the address has an account or an invitation, a sign-in link is on its way."
        : result.Message,
    );
    setReady(false);
    window.setTimeout(() => setReady(true), RESEND_AFTER_MS);
  }

  return (
    <div className="space-y-4">
      <p role="status" className="text-ink">
        If the address has an account or an invitation, a sign-in link is on its way. The link works
        once and expires in 15 minutes.
      </p>
      {ready ? (
        <form onSubmit={(event) => void resend(event)} className="max-w-md space-y-3" noValidate>
          <label htmlFor="resend-email" className="block font-semibold text-ink">
            Email address
          </label>
          <input
            id="resend-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={254}
            className="w-full rounded border border-line bg-white px-3 py-2 text-ink"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded bg-accent px-4 py-2 font-semibold text-white disabled:opacity-60"
          >
            {busy ? "Sending…" : "Send the link again"}
          </button>
        </form>
      ) : (
        <p className="text-sm text-muted">You can ask for another link after 60 seconds.</p>
      )}
      {message === "" ? null : (
        <p role="status" className="text-ink">
          {message}
        </p>
      )}
    </div>
  );
}
