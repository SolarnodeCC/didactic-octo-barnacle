"use client";

import { type DecisionStatus } from "@roi/models";
import { type FormEvent, useState } from "react";
import {
  NOTE_MAX,
  submitDecision,
  submitReview,
  submitActivate,
  submitRerun,
  submitRescore,
  submitVisibility,
  type WriteOutcome,
} from "../lib/decision-forms";
import { DECISION_LABEL } from "../lib/labels";

/**
 * The review and decision forms of the detail page (REQ-SCORE-007, REQ-DASH-004, ADR 0161).
 * The page reloads after a write, so the panels and their histories come from the API again.
 */

type Phase = "idle" | "sending" | "failed";

const BUTTON = "rounded bg-accent px-4 py-2 font-semibold text-white disabled:opacity-60";
const FIELD = "w-full rounded border border-line bg-white px-3 py-2 text-ink";

function useWrite() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState("");
  async function run(write: () => Promise<WriteOutcome>) {
    setPhase("sending");
    const outcome = await write();
    if (outcome.Ok) {
      window.location.reload();
      return;
    }
    setPhase("failed");
    setMessage(outcome.Message);
  }
  return { phase, message, run };
}

function text(form: HTMLFormElement, name: string): string {
  const value = new FormData(form).get(name);
  return typeof value === "string" ? value : "";
}

export function ScoreReviewForm({
  opportunityId,
  scoreId,
}: {
  opportunityId: string;
  scoreId: string;
}) {
  const { phase, message, run } = useWrite();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const state = text(form, "review-state") === "disputed" ? "disputed" : "confirmed";
    await run(() => submitReview(opportunityId, scoreId, state, text(form, "review-reason")));
  }
  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <fieldset className="space-y-1">
        <legend className="font-semibold text-ink">Your review of the current score</legend>
        <label className="mr-4 inline-flex items-center gap-2">
          <input type="radio" name="review-state" value="confirmed" defaultChecked /> Confirm
        </label>
        <label className="inline-flex items-center gap-2">
          <input type="radio" name="review-state" value="disputed" /> Dispute
        </label>
      </fieldset>
      <div className="space-y-1">
        <label htmlFor="review-reason" className="block font-semibold text-ink">
          Reason (needed for a dispute, at most {NOTE_MAX} characters)
        </label>
        <textarea
          id="review-reason"
          name="review-reason"
          rows={3}
          maxLength={NOTE_MAX}
          className={FIELD}
        />
      </div>
      <p className="text-sm text-muted">A review never changes the score or the ranking.</p>
      {phase === "failed" ? (
        <p role="alert" className="text-ink">
          {message}
        </p>
      ) : null}
      <button type="submit" disabled={phase === "sending"} className={BUTTON}>
        {phase === "sending" ? "Saving…" : "Save review"}
      </button>
    </form>
  );
}

const STATUSES: readonly DecisionStatus[] = ["pursued", "parked", "rejected"];

export function DecisionForm({ opportunityId }: { opportunityId: string }) {
  const { phase, message, run } = useWrite();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const chosen = STATUSES.find((status) => status === text(form, "decision-status"));
    if (chosen === undefined) return;
    await run(() => submitDecision(opportunityId, chosen, text(form, "decision-note")));
  }
  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <div className="space-y-1">
        <label htmlFor="decision-status" className="block font-semibold text-ink">
          New status
        </label>
        <select
          id="decision-status"
          name="decision-status"
          defaultValue="pursued"
          className={FIELD}
        >
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {DECISION_LABEL[status]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <label htmlFor="decision-note" className="block font-semibold text-ink">
          Decision note (optional, at most {NOTE_MAX} characters)
        </label>
        <textarea
          id="decision-note"
          name="decision-note"
          rows={3}
          maxLength={NOTE_MAX}
          className={FIELD}
        />
      </div>
      <p className="text-sm text-muted">The status never changes the score or the ranking.</p>
      {phase === "failed" ? (
        <p role="alert" className="text-ink">
          {message}
        </p>
      ) : null}
      <button type="submit" disabled={phase === "sending"} className={BUTTON}>
        {phase === "sending" ? "Saving…" : "Record status"}
      </button>
    </form>
  );
}

/** Hide or unhide, for admins (REQ-ADM-001, ADR 0165). */
export function VisibilityForm({
  opportunityId,
  hidden,
}: {
  opportunityId: string;
  hidden: boolean;
}) {
  const { phase, message, run } = useWrite();
  const action = hidden ? "unhide" : "hide";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = text(event.currentTarget, "visibility-reason");
    await run(() => submitVisibility(opportunityId, action, reason));
  }
  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <div className="space-y-1">
        <label htmlFor="visibility-reason" className="block font-semibold text-ink">
          {hidden
            ? `Reason for showing it again (optional, at most ${NOTE_MAX} characters)`
            : `Reason for hiding (required, at most ${NOTE_MAX} characters)`}
        </label>
        <textarea
          id="visibility-reason"
          name="visibility-reason"
          rows={2}
          maxLength={NOTE_MAX}
          aria-required={!hidden}
          className={FIELD}
        />
      </div>
      <p className="text-sm text-muted">
        {hidden
          ? "It returns to the lists, Home, the matrix, and trends."
          : "It leaves the lists, Home, the matrix, trends, and search for every user. Its data and history stay."}
      </p>
      {phase === "failed" ? (
        <p role="alert" className="text-ink">
          {message}
        </p>
      ) : null}
      <button type="submit" disabled={phase === "sending"} className={BUTTON}>
        {phase === "sending" ? "Saving…" : hidden ? "Show again" : "Hide opportunity"}
      </button>
    </form>
  );
}

export function RerunForm({ candidateId, complete }: { candidateId: string; complete: boolean }) {
  const { phase, message, run } = useWrite();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = text(event.currentTarget, "rerun-reason");
    await run(() => submitRerun(candidateId, complete, reason));
  }
  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <div className="space-y-1">
        <label htmlFor="rerun-reason" className="block font-semibold text-ink">
          {`Reason for running it again (optional, at most ${NOTE_MAX} characters)`}
        </label>
        <textarea
          id="rerun-reason"
          name="rerun-reason"
          rows={2}
          maxLength={NOTE_MAX}
          className={FIELD}
        />
      </div>
      <p className="text-sm text-muted">
        {complete
          ? "Every step runs again from the first one. The current outputs and score stay until the new run scores it."
          : "The run continues from the first step that did not complete, and reuses the completed ones."}
      </p>
      {phase === "failed" ? (
        <p role="alert" className="text-ink">
          {message}
        </p>
      ) : null}
      <button type="submit" disabled={phase === "sending"} className={BUTTON}>
        {phase === "sending" ? "Starting…" : complete ? "Run again from the start" : "Run again"}
      </button>
    </form>
  );
}

/** Starts a rescore under one score model version (REQ-ADM-003, ADR 0170). */
export function RescoreButton({ version, disabled }: { version: string; disabled: boolean }) {
  const { phase, message, run } = useWrite();
  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={disabled || phase === "sending"}
        onClick={() => run(() => submitRescore(version))}
        className={BUTTON}
      >
        {phase === "sending" ? "Starting…" : `Rescore under ${version}`}
      </button>
      {phase === "failed" ? (
        <p role="alert" className="text-ink">
          {message}
        </p>
      ) : null}
    </div>
  );
}

/** Makes one score model the active one; every ranking moves to it at once (REQ-ADM-003 AC3). */
export function ActivateButton({ version, disabled }: { version: string; disabled: boolean }) {
  const { phase, message, run } = useWrite();
  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={disabled || phase === "sending"}
        onClick={() => run(() => submitActivate(version))}
        className={BUTTON}
      >
        {phase === "sending" ? "Switching…" : `Make ${version} active`}
      </button>
      {phase === "failed" ? (
        <p role="alert" className="text-ink">
          {message}
        </p>
      ) : null}
    </div>
  );
}
