"use client";

import { useEffect, useState } from "react";
import { callApi } from "../lib/client-api";

const RESEND_AFTER_MS = 60_000;
const EMAIL_KEY = "roi-sign-in-email";

/** Check your email (screens.md): the same text for every address; resend after 60 seconds. */
export function SignInSentPanel() {
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), RESEND_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);

  async function resend() {
    const email = sessionStorage.getItem(EMAIL_KEY);
    if (email === null || email === "") {
      window.location.assign("/sign-in");
      return;
    }
    const result = await callApi("/auth/sign-in", "POST", { Email: email });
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
        <button
          type="button"
          onClick={() => void resend()}
          className="rounded bg-accent px-4 py-2 font-semibold text-white"
        >
          Send the link again
        </button>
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

export { EMAIL_KEY };
