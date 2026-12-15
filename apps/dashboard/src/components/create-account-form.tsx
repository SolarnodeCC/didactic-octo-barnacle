"use client";

import { type FormEvent, useState } from "react";
import { callApi } from "../lib/client-api";

/**
 * Account creation for an invited person (REQ-ACC-003): a name and the acceptance of the
 * current terms version.
 */
export function CreateAccountForm({ termsVersion }: { termsVersion: string }) {
  const [state, setState] = useState<"idle" | "sending" | "failed">("idle");
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = form.get("name");
    if (typeof name !== "string") return;
    if (form.get("terms") !== "on") {
      setState("failed");
      setMessage("Accept the terms and the privacy policy to create the account.");
      return;
    }
    setState("sending");
    const result = await callApi("/auth/account", "POST", {
      Name: name,
      TermsVersion: termsVersion,
    });
    if (result.Ok) {
      window.location.assign("/");
    } else {
      setState("failed");
      setMessage(result.Message);
    }
  }

  return (
    <form onSubmit={submit} className="max-w-md space-y-4" noValidate>
      <div className="space-y-1">
        <label htmlFor="name" className="block font-semibold text-ink">
          Your name
        </label>
        <input
          id="name"
          name="name"
          type="text"
          autoComplete="name"
          required
          maxLength={100}
          className="w-full rounded border border-line bg-white px-3 py-2 text-ink"
        />
      </div>
      <div className="flex items-start gap-2">
        <input id="terms" name="terms" type="checkbox" required className="mt-1" />
        <label htmlFor="terms" className="text-ink">
          I accept the{" "}
          <a href="/legal/terms" className="text-accent underline underline-offset-2">
            terms of use
          </a>{" "}
          and the{" "}
          <a href="/legal/privacy" className="text-accent underline underline-offset-2">
            privacy policy
          </a>{" "}
          (version {termsVersion}).
        </label>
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
        Create account
      </button>
    </form>
  );
}
