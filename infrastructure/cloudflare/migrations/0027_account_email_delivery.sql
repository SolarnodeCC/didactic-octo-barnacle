-- Delivery of account emails (ADR 0154; REQ-ACC-007 AC3). An invitation records the Resend email
-- ID of its last email and what Resend reported for it, so an administrator sees a bounce or a
-- complaint. `account_webhook_event` holds the IDs of webhook deliveries already handled, so a
-- replayed delivery changes nothing; it holds no email address.

ALTER TABLE invitation ADD COLUMN delivery_email_id TEXT;
ALTER TABLE invitation ADD COLUMN delivery_state TEXT
  CHECK (delivery_state IN ('sent', 'failed', 'bounced', 'complained'));

CREATE INDEX invitation_delivery_email_idx ON invitation (delivery_email_id);

CREATE TABLE account_webhook_event (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL,
  received_at TEXT NOT NULL
);
