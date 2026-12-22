"use client";

import { type FormEvent, useState } from "react";
import { callApi } from "../lib/client-api";

const BUTTON = "rounded bg-accent px-4 py-2 font-semibold text-white disabled:opacity-60";
const FIELD = "w-full rounded border border-line bg-white px-3 py-2 text-ink";

function useAction() {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(path: string, method: "POST" | "PATCH", body: Record<string, unknown>) {
    setBusy(true);
    const result = await callApi(path, method, body);
    setBusy(false);
    if (result.Ok) window.location.reload();
    else setMessage(result.Message);
  }
  return { message, busy, run };
}

export function InviteForm() {
  const { message, busy, run } = useAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = form.get("email");
    const role = form.get("role");
    if (typeof email !== "string" || typeof role !== "string") return;
    await run("/admin/invitations", "POST", { Email: email, Role: role });
  }
  return (
    <form onSubmit={submit} className="max-w-md space-y-3" noValidate>
      <label htmlFor="invite-email" className="block font-semibold text-ink">
        Email
      </label>
      <input id="invite-email" name="email" type="email" required className={FIELD} />
      <label htmlFor="invite-role" className="block font-semibold text-ink">
        Role
      </label>
      <select id="invite-role" name="role" className={FIELD} defaultValue="viewer">
        <option value="viewer">viewer</option>
        <option value="analyst">analyst</option>
        <option value="admin">admin</option>
      </select>
      {message === "" ? null : (
        <p role="alert" className="text-ink">
          {message}
        </p>
      )}
      <button type="submit" disabled={busy} className={BUTTON}>
        Invite
      </button>
    </form>
  );
}

export function InvitationActions({ id, pending }: { id: string; pending: boolean }) {
  const { message, busy, run } = useAction();
  if (!pending) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        disabled={busy}
        className={BUTTON}
        onClick={() => void run(`/admin/invitations/${encodeURIComponent(id)}/resend`, "POST", {})}
      >
        Resend
      </button>
      <button
        type="button"
        disabled={busy}
        className="rounded border border-line px-3 py-1 text-sm"
        onClick={() => void run(`/admin/invitations/${encodeURIComponent(id)}/revoke`, "POST", {})}
      >
        Revoke
      </button>
      {message === "" ? null : (
        <p role="alert" className="text-ink">
          {message}
        </p>
      )}
    </div>
  );
}

export function UserActions({ id, role, active }: { id: string; role: string; active: boolean }) {
  const { message, busy, run } = useAction();
  const [selected, setSelected] = useState(role);
  if (!active) return <span className="text-sm text-muted">Deactivated</span>;
  function changeRole() {
    if (selected === role) return;
    // Granting or removing admin is confirmed: a role change takes effect at once.
    if (
      (selected === "admin" || role === "admin") &&
      !window.confirm(`Change this user's role from ${role} to ${selected}?`)
    ) {
      return;
    }
    void run(`/admin/users/${encodeURIComponent(id)}`, "PATCH", { Role: selected });
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`role-${id}`}>
        Role
      </label>
      <select
        id={`role-${id}`}
        value={selected}
        className="rounded border border-line px-2 py-1 text-sm"
        disabled={busy}
        onChange={(event) => setSelected(event.target.value)}
      >
        <option value="viewer">viewer</option>
        <option value="analyst">analyst</option>
        <option value="admin">admin</option>
      </select>
      <button
        type="button"
        disabled={busy || selected === role}
        className="rounded border border-line px-3 py-1 text-sm"
        onClick={changeRole}
      >
        Change role
      </button>
      <button
        type="button"
        disabled={busy}
        className="rounded border border-line px-3 py-1 text-sm"
        onClick={() =>
          void run(`/admin/users/${encodeURIComponent(id)}`, "PATCH", { Status: "deactivated" })
        }
      >
        Deactivate
      </button>
      {message === "" ? null : (
        <p role="alert" className="text-ink">
          {message}
        </p>
      )}
    </div>
  );
}

export function ReplayForm() {
  const { message, busy, run } = useAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = new FormData(event.currentTarget).get("messageId");
    if (typeof id !== "string") return;
    await run("/admin/queue/replay", "POST", { MessageId: id });
  }
  return (
    <form onSubmit={submit} className="max-w-md space-y-3" noValidate>
      <label htmlFor="message-id" className="block font-semibold text-ink">
        Dead-lettered message ID
      </label>
      <input id="message-id" name="messageId" required className={FIELD} />
      {message === "" ? null : (
        <p role="alert" className="text-ink">
          {message}
        </p>
      )}
      <button type="submit" disabled={busy} className={BUTTON}>
        Replay
      </button>
    </form>
  );
}

export function EraseAuthorForm() {
  const { message, busy, run } = useAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const id = form.get("authorId");
    const reason = form.get("reason");
    if (typeof id !== "string" || typeof reason !== "string") return;
    await run(`/admin/authors/${encodeURIComponent(id)}/erase`, "POST", { Reason: reason });
  }
  return (
    <form onSubmit={submit} className="max-w-md space-y-3" noValidate>
      <label htmlFor="author-id" className="block font-semibold text-ink">
        Author ID
      </label>
      <input id="author-id" name="authorId" required className={FIELD} />
      <label htmlFor="erase-reason" className="block font-semibold text-ink">
        Reason
      </label>
      <select id="erase-reason" name="reason" className={FIELD} defaultValue="author-request">
        <option value="author-request">author-request</option>
        <option value="legal-order">legal-order</option>
        <option value="ingested-in-error">ingested-in-error</option>
      </select>
      {message === "" ? null : (
        <p role="alert" className="text-ink">
          {message}
        </p>
      )}
      <button type="submit" disabled={busy} className={BUTTON}>
        Erase author
      </button>
    </form>
  );
}
