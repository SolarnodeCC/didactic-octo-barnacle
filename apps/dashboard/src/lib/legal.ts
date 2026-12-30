/**
 * The text of the legal pages (REQ-ACC-011). The processors and retention periods mirror
 * docs/kt/architecture/privacy.md, and a test fails when the two differ. The platform is
 * non-commercial, so the text needs no approval of the owner and no legal review (ADR 0178); the
 * pages say what they are instead.
 */

export type LegalDocument = {
  /** The version a new account accepts; it must equal the API's `AUTH_TERMS_VERSION` default. */
  Version: string;
  /** The date of this version, `YYYY-MM-DD`. */
  Date: string;
};

/** What the terms and privacy pages say about themselves (ADR 0178). */
export const NOTICE =
  "This platform is a non-commercial research tool for invited users. This page describes how it works; it is not a commercial contract and has had no legal review.";

export const TERMS: LegalDocument = { Version: "terms-1", Date: "2026-12-15" };

export const PRIVACY: LegalDocument = { Version: "privacy-4", Date: "2026-12-30" };

export type Processor = { Name: string; Purpose: string; Data: string };

/** The processors of personal and platform data (REQ-ACC-011 AC2). */
export const PROCESSORS: readonly Processor[] = [
  {
    Name: "Cloudflare",
    Purpose: "Hosting, storage, the AI gateway, and the model calls on Workers AI",
    Data: "All platform data, including your account and sign-in records",
  },
  {
    Name: "Anthropic",
    Purpose: "Judging the quality of the model steps in evaluations only",
    Data: "Public abstracts of the evaluation sets and prompts; never user data",
  },
  {
    Name: "Resend",
    Purpose: "Delivering invitations and sign-in links by email",
    Data: "Your email address",
  },
  {
    Name: "Tavily",
    Purpose: "Web search for the market and competition steps",
    Data: "Search queries built from publication topics; never user data",
  },
];

export type RetentionPeriod = { What: string; Period: string };

/** How long each class of data is kept (REQ-ACC-011 AC2, REQ-NFR-015). */
export const RETENTION: readonly RetentionPeriod[] = [
  {
    What: "Raw source records",
    Period: "12 months, then reduced to the normalized publication",
  },
  {
    What: "Publications, candidates, agent outputs, and scores",
    Period: "As long as the publication is kept; removed on request",
  },
  {
    What: "Stored PDFs and extracted text",
    Period: "As long as the license allows; removed with the publication",
  },
  { What: "Model call records", Period: "12 months, then kept as daily totals" },
  { What: "Run reports", Period: "12 months" },
  { What: "Live quality judgements and review cases", Period: "12 months" },
  { What: "Your name, email address, and role", Period: "Until you delete your account" },
  {
    What: "Your score reviews and decisions",
    Period: "As long as the opportunity is kept; without your name after you delete your account",
  },
  { What: "Sign-in records and sessions", Period: "6 months" },
  { What: "Audit events", Period: "6 months" },
  { What: "Invitations", Period: "30 days after acceptance, revocation, or expiry" },
  { What: "Provider webhook event IDs", Period: "30 days" },
  { What: "Backups", Period: "30 days (the D1 Time Travel window)" },
];
