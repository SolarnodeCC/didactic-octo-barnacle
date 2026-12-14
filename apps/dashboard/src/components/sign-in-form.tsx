"use client";

import { type FormEvent, useState } from "react";
import { callApi } from "../lib/client-api";
import { NEXT_PATH_COOKIE, NEXT_PATH_MAX_AGE_SECONDS, safeNextPath } from "../lib/next-path";

/**
 * The sign-in form (REQ-ACC-004): it always ends in the same message, whether or not the
 * address has an account. The requested page waits in a cookie for the link (REQ-DASH-014 AC2).
 */
export function SignInForm({ next }: { next: string | null }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get("email");
    if (typeof email !== "string") return;
    setState("sending");
    const target = safeNextPath(next);
    if (target !== null) {
      document.cookie = `${NEXT_PATH_COOKIE}=${encodeURIComponent(target)}; Path=/; Max-Age=${NEXT_PATH_MAX_AGE_SECONDS}; Secure; SameSite=Lax`;
    }
    const result = await callApi("/auth/sign-in", "POST", { Email: email });
    if (result.Ok) {
      setState("sent");
    } else {
      setState("failed");
      setMessage(result.Message);
    }
  }

  if (state === "sent") {
    return (
      <p role="status" className="text-ink">
        If the address has an account or an invitation, a sign-in link is on its way. The link works
        once and expires in 15 minutes.
      </p>
    );
  }
  return (
    <form onSubmit={submit} className="max-w-md space-y-4" noValidate>
      <div className="space-y-1">
        <label htmlFor="email" className="block font-semibold text-ink">
          Email address
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          className="w-full rounded border border-line bg-white px-3 py-2 text-ink"
        />
      </div>
      {state === "failed" ? (
        <p role="alert" className="text-ink">
          {message}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={state === "sending"}
        className="rounded bg-accent px-4 py-2 font-semibold text-white disabled:opacity-60"
      >
        {state === "sending" ? "Sending…" : "Send sign-in link"}
      </button>
    </form>
  );
}
