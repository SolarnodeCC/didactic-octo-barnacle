"use client";

import { type FormEvent, useState } from "react";
import { callApi } from "../lib/client-api";

const BUTTON = "rounded bg-accent px-4 py-2 font-semibold text-white disabled:opacity-60";
const FIELD = "w-full rounded border border-line bg-white px-3 py-2 text-ink";

export function NameForm({ name }: { name: string }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("name");
    if (typeof value !== "string") return;
    setBusy(true);
    const result = await callApi("/auth/me", "PATCH", { Name: value });
    setBusy(false);
    if (result.Ok) window.location.reload();
    else setMessage(result.Message);
  }
  return (
    <form onSubmit={submit} className="max-w-md space-y-3" noValidate>
      <label htmlFor="name" className="block font-semibold text-ink">
        Name
      </label>
      <input id="name" name="name" defaultValue={name} maxLength={100} required className={FIELD} />
      {message === "" ? null : (
        <p role="alert" className="text-ink">
          {message}
        </p>
      )}
      <button type="submit" disabled={busy} className={BUTTON}>
        {busy ? "Saving…" : "Save name"}
      </button>
    </form>
  );
}

export function RevokeOthersButton() {
  const [message, setMessage] = useState("");
  async function revoke() {
    const result = await callApi("/auth/me/sessions/revoke-others", "POST", {});
    if (result.Ok) window.location.reload();
    else setMessage(result.Message);
  }
  return (
    <div className="space-y-2">
      <button type="button" onClick={() => void revoke()} className={BUTTON}>
        End other sessions
      </button>
      {message === "" ? null : (
        <p role="alert" className="text-ink">
          {message}
        </p>
      )}
    </div>
  );
}

export function DeleteAccountButton() {
  const [message, setMessage] = useState("");
  async function remove() {
    const result = await callApi("/auth/me", "DELETE", {});
    if (result.Ok) window.location.assign("/sign-in");
    else setMessage(result.Message);
  }
  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => void remove()}
        className="rounded border border-line px-4 py-2 font-semibold text-ink"
      >
        Delete account
      </button>
      {message === "" ? null : (
        <p role="alert" className="text-ink">
          {message}
        </p>
      )}
    </div>
  );
}
