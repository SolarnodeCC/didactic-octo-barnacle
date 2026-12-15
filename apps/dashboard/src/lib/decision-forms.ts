import {
  ActivateScoreModelRequestSchema,
  CreateDecisionRequestSchema,
  CreateScoreReviewRequestSchema,
  HideOpportunityRequestSchema,
  RerunCandidateRequestSchema,
  RescoreRequestSchema,
  UnhideOpportunityRequestSchema,
  type DecisionStatus,
  type UserRole,
} from "@roi/models";
import { callApi } from "./client-api";

/**
 * The two writes of the detail page (REQ-SCORE-007, REQ-DASH-004, ADR 0161): check the input
 * with the same schema the API uses, send it with the CSRF token, and turn the answer into one
 * sentence for the person. A review or decision never changes the score (REQ-SCORE-007 AC3).
 */

export const NOTE_MAX = 500;

export type WriteOutcome = { Ok: true } | { Ok: false; Message: string };

/** Viewers see the panels but get no action (REQ-NFR-012, REQ-SCORE-007 AC6, REQ-DASH-004 AC1). */
export function canWrite(role: UserRole): boolean {
  return role === "analyst" || role === "admin";
}

function trimmed(text: string): string | undefined {
  const value = text.trim();
  return value === "" ? undefined : value;
}

function failure(status: number, message: string, conflict: string): WriteOutcome {
  if (status === 409) return { Ok: false, Message: conflict };
  if (status === 403) {
    return { Ok: false, Message: "Your role cannot do this, or your session changed. Reload." };
  }
  if (status === 401) return { Ok: false, Message: "Your session ended. Sign in again." };
  return { Ok: false, Message: message };
}

export async function submitReview(
  opportunityId: string,
  scoreId: string,
  state: "confirmed" | "disputed",
  reason: string,
  fetcher: typeof fetch = fetch,
): Promise<WriteOutcome> {
  const request = CreateScoreReviewRequestSchema.safeParse({
    ScoreId: scoreId,
    State: state,
    Reason: trimmed(reason),
  });
  if (!request.success) {
    return state === "disputed" && trimmed(reason) === undefined
      ? { Ok: false, Message: "Give a reason for the dispute." }
      : { Ok: false, Message: `Keep the reason to ${NOTE_MAX} characters.` };
  }
  const result = await callApi(
    `/api/v1/opportunities/${encodeURIComponent(opportunityId)}/reviews`,
    "POST",
    request.data,
    fetcher,
  );
  if (result.Ok) return { Ok: true };
  return failure(
    result.Status,
    result.Message,
    "The score changed since you opened this page. Reload to review the current score.",
  );
}

export async function submitDecision(
  opportunityId: string,
  status: DecisionStatus,
  note: string,
  fetcher: typeof fetch = fetch,
): Promise<WriteOutcome> {
  const request = CreateDecisionRequestSchema.safeParse({ Status: status, Note: trimmed(note) });
  if (!request.success) {
    return { Ok: false, Message: `Keep the note to ${NOTE_MAX} characters.` };
  }
  const result = await callApi(
    `/api/v1/opportunities/${encodeURIComponent(opportunityId)}/status`,
    "POST",
    request.data,
    fetcher,
  );
  if (result.Ok) return { Ok: true };
  return failure(result.Status, result.Message, result.Message);
}

/** Hiding and unhiding are admin actions (REQ-ADM-001, ADR 0165). */
export function isAdmin(role: UserRole): boolean {
  return role === "admin";
}

/** Hides an opportunity (a reason is required) or shows it again (the reason is optional). */
export async function submitVisibility(
  opportunityId: string,
  action: "hide" | "unhide",
  reason: string,
  fetcher: typeof fetch = fetch,
): Promise<WriteOutcome> {
  const request =
    action === "hide"
      ? HideOpportunityRequestSchema.safeParse({ Reason: trimmed(reason) })
      : UnhideOpportunityRequestSchema.safeParse({ Reason: trimmed(reason) });
  if (!request.success) {
    return action === "hide" && trimmed(reason) === undefined
      ? { Ok: false, Message: "Give a reason for hiding this opportunity." }
      : { Ok: false, Message: `Keep the reason to ${NOTE_MAX} characters.` };
  }
  const result = await callApi(
    `/admin/opportunities/${encodeURIComponent(opportunityId)}/${action}`,
    "POST",
    request.data,
    fetcher,
  );
  if (result.Ok) return { Ok: true };
  // A 404 here means the role changed: admin paths answer 404 to other roles.
  if (result.Status === 404) {
    return { Ok: false, Message: "Your role cannot do this, or your session changed. Reload." };
  }
  return failure(result.Status, result.Message, result.Message);
}

/**
 * An admin runs a candidate again (REQ-ADM-002, ADR 0166). An incomplete run continues from its
 * first failed step; a complete one starts from the first step only when `fromStart` is set.
 * The API's message says why it refused: a run in progress, or the day's budget spent.
 */
export async function submitRerun(
  candidateId: string,
  fromStart: boolean,
  reason: string,
  fetcher: typeof fetch = fetch,
): Promise<WriteOutcome> {
  const request = RerunCandidateRequestSchema.safeParse({
    ...(fromStart ? { FromStart: true } : {}),
    Reason: trimmed(reason),
  });
  if (!request.success) {
    return { Ok: false, Message: `Keep the reason to ${NOTE_MAX} characters.` };
  }
  const result = await callApi(
    `/admin/candidates/${encodeURIComponent(candidateId)}/rerun`,
    "POST",
    request.data,
    fetcher,
  );
  if (result.Ok) return { Ok: true };
  if (result.Status === 404) {
    return { Ok: false, Message: "Your role cannot do this, or your session changed. Reload." };
  }
  return failure(result.Status, result.Message, result.Message);
}

/** Starts a rescore under a score model version (REQ-ADM-003, ADR 0170). */
export async function submitRescore(
  version: string,
  fetcher: typeof fetch = fetch,
): Promise<WriteOutcome> {
  const request = RescoreRequestSchema.safeParse({ ScoreModelVersion: version });
  if (!request.success) return { Ok: false, Message: "Choose a score model." };
  const result = await callApi("/admin/opportunities/rescore", "POST", request.data, fetcher);
  if (result.Ok) return { Ok: true };
  if (result.Status === 404) return { Ok: false, Message: result.Message };
  return failure(result.Status, result.Message, "A rescore is already running. Reload to see it.");
}

/**
 * Makes a score model the active one (REQ-ADM-003 AC3, ADR 0170). The API refuses while a
 * rescore runs or while the model does not cover every scored opportunity, and says which.
 */
export async function submitActivate(
  version: string,
  fetcher: typeof fetch = fetch,
): Promise<WriteOutcome> {
  const request = ActivateScoreModelRequestSchema.safeParse({ Version: version });
  if (!request.success) return { Ok: false, Message: "Choose a score model." };
  const result = await callApi("/admin/score-models/active", "PATCH", request.data, fetcher);
  if (result.Ok) return { Ok: true };
  return failure(result.Status, result.Message, result.Message);
}
