"use client";

import { useState } from "react";
import { callApi } from "../lib/client-api";

const TOKEN = /^[A-Za-z0-9_-]{43}$/u;

/** Continue after a mail link (REQ-ACC-004 AC6): a GET never consumes the token. */
export function LinkContinueForm({ token }: { token: string | null }) {
  const [busy, setBusy] = useState(false);
  const valid = token !== null && TOKEN.test(token);

  async function submit() {
    if (!valid || token === null) {
      window.location.assign("/link/problem");
      return;
    }
    setBusy(true);
    const result = await callApi("/auth/link/continue", "POST", { Token: token });
    if (!result.Ok) {
      window.location.assign("/link/problem");
      return;
    }
    const next =
      typeof result.Body === "object" &&
      result.Body !== null &&
      "Next" in result.Body &&
      typeof result.Body.Next === "string"
        ? result.Body.Next
        : "/";
    window.location.assign(next);
  }

  if (!valid) {
    return (
      <p className="text-ink">
        This link is no longer valid.{" "}
        <a href="/sign-in" className="text-accent underline underline-offset-2">
          Ask for a new one
        </a>
        .
      </p>
    );
  }
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void submit()}
      className="rounded bg-accent px-4 py-2 font-semibold text-white disabled:opacity-60"
    >
      {busy ? "Continuing…" : "Continue"}
    </button>
  );
}
