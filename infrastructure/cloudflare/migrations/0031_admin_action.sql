-- Admin actions on opportunities (ADR 0165; REQ-ADM-001, REQ-ADM-002, REQ-ADM-003): who hid,
-- unhid, reran, or rescored an opportunity, when, and why. The user is cleared when the account
-- is deleted (REQ-ACC-008 AC2); the audit log keeps the opaque actor ID. A hide needs a reason.
CREATE TABLE admin_action (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organization (id),
  opportunity_id TEXT NOT NULL REFERENCES opportunity (id),
  user_id TEXT REFERENCES app_user (id),
  action TEXT NOT NULL CHECK (action IN ('hide', 'unhide', 'rerun', 'rescore')),
  reason TEXT CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  CHECK (action <> 'hide' OR reason IS NOT NULL)
);

CREATE INDEX admin_action_opportunity_idx
  ON admin_action (organization_id, opportunity_id, created_at);
