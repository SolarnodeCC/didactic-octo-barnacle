"use client";

import { useState } from "react";
import { callApi } from "../lib/client-api";

/** Ends the current session (REQ-ACC-004) and returns to sign-in. */
export function SignOutButton() {
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    await callApi("/auth/sign-out", "POST", {});
    window.location.assign("/sign-in");
  }
  return (
    <button
      type="button"
      onClick={signOut}
      disabled={busy}
      className="rounded border border-line px-3 py-1 text-sm text-ink disabled:opacity-60"
    >
      Sign out
    </button>
  );
}
