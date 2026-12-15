/**
 * Account settings of one environment (REQ-ACC-002, REQ-ACC-004 AC4), read from the Worker's
 * variables with the defaults of the requirements.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type AuthConfig = {
  /** The one organization of the MVP (REQ-NFR-018 AC1). */
  OrganizationId: string;
  /** The terms version a new account accepts (REQ-ACC-011 AC3). */
  TermsVersion: string;
  SessionAbsoluteMs: number;
  SessionIdleMs: number;
  AdminSessionAbsoluteMs: number;
  InvitationTtlMs: number;
  SignInLinkTtlMs: number;
  PendingInvitationCap: number;
  /** Lower-case email domains that may be invited; empty allows every domain. */
  AllowedDomains: readonly string[];
  /** The address that may claim the first admin account while no user exists (ADR 0153). */
  BootstrapAdminEmail: string | null;
};

export const DEFAULT_AUTH_CONFIG: AuthConfig = {
  OrganizationId: "org_default",
  TermsVersion: "terms-1",
  SessionAbsoluteMs: 7 * DAY_MS,
  SessionIdleMs: DAY_MS,
  AdminSessionAbsoluteMs: DAY_MS,
  InvitationTtlMs: 7 * DAY_MS,
  SignInLinkTtlMs: 15 * 60 * 1000,
  PendingInvitationCap: 50,
  AllowedDomains: [],
  BootstrapAdminEmail: null,
};

/** A positive whole number of hours from a variable, or the default. */
function hours(value: string | undefined, fallbackMs: number): number {
  const parsed = Number(value);
  return value && Number.isInteger(parsed) && parsed > 0 ? parsed * HOUR_MS : fallbackMs;
}

export type AuthVars = {
  AUTH_TERMS_VERSION?: string;
  AUTH_SESSION_HOURS?: string;
  AUTH_SESSION_IDLE_HOURS?: string;
  AUTH_ADMIN_SESSION_HOURS?: string;
  AUTH_PENDING_INVITATION_CAP?: string;
  AUTH_ALLOWED_DOMAINS?: string;
  AUTH_BOOTSTRAP_ADMIN_EMAIL?: string;
};

export function authConfig(vars: AuthVars): AuthConfig {
  const cap = Number(vars.AUTH_PENDING_INVITATION_CAP);
  const bootstrap = vars.AUTH_BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  return {
    ...DEFAULT_AUTH_CONFIG,
    TermsVersion: vars.AUTH_TERMS_VERSION?.trim() || DEFAULT_AUTH_CONFIG.TermsVersion,
    SessionAbsoluteMs: hours(vars.AUTH_SESSION_HOURS, DEFAULT_AUTH_CONFIG.SessionAbsoluteMs),
    SessionIdleMs: hours(vars.AUTH_SESSION_IDLE_HOURS, DEFAULT_AUTH_CONFIG.SessionIdleMs),
    AdminSessionAbsoluteMs: hours(
      vars.AUTH_ADMIN_SESSION_HOURS,
      DEFAULT_AUTH_CONFIG.AdminSessionAbsoluteMs,
    ),
    PendingInvitationCap:
      Number.isInteger(cap) && cap > 0 ? cap : DEFAULT_AUTH_CONFIG.PendingInvitationCap,
    AllowedDomains: (vars.AUTH_ALLOWED_DOMAINS ?? "")
      .split(",")
      .map((domain) => domain.trim().toLowerCase())
      .filter((domain) => domain !== ""),
    BootstrapAdminEmail: bootstrap ? bootstrap : null,
  };
}
