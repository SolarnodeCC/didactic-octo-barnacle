-- Accounts and sign-in (ADR 0011, ADR 0153; REQ-ACC-001 to REQ-ACC-004, REQ-ACC-006, REQ-ACC-009,
-- REQ-NFR-018). Tokens and session IDs are stored only as SHA-256 hashes. Every table here carries
-- the organization; the MVP has one, created below.

CREATE TABLE organization (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

INSERT INTO organization (id, name, created_at)
VALUES ('org_default', 'Default organization', '2026-12-14T00:00:00.000Z');

-- `app_user` because `user` is a keyword in some SQL dialects. The email is stored lower case.
CREATE TABLE app_user (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organization (id),
  email TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  role TEXT NOT NULL CHECK (role IN ('viewer', 'analyst', 'admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deactivated')),
  terms_version TEXT NOT NULL,
  terms_accepted_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX app_user_email_uidx ON app_user (email);
CREATE INDEX app_user_organization_idx ON app_user (organization_id, created_at);

-- An invitation is pending until the account is created (accepted) or an admin revokes it;
-- expiry is read from `expires_at`. Resending replaces the token hash and the expiry.
CREATE TABLE invitation (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organization (id),
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'analyst', 'admin')),
  invited_by TEXT REFERENCES app_user (id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
  accepted_user_id TEXT REFERENCES app_user (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX invitation_organization_idx ON invitation (organization_id, status, created_at);
CREATE INDEX invitation_email_idx ON invitation (email, status);

-- A one-time sign-in link: for a user, or for a pending invitation without an account.
CREATE TABLE sign_in_link (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organization (id),
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT REFERENCES app_user (id),
  invitation_id TEXT REFERENCES invitation (id),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  CHECK ((user_id IS NULL) <> (invitation_id IS NULL))
);

-- A session: of a user, or of an invited person who can only create the account.
CREATE TABLE user_session (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organization (id),
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT REFERENCES app_user (id),
  invitation_id TEXT REFERENCES invitation (id),
  device TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT,
  CHECK ((user_id IS NULL) <> (invitation_id IS NULL))
);

CREATE INDEX user_session_user_idx ON user_session (user_id, created_at);
CREATE INDEX user_session_invitation_idx ON user_session (invitation_id);

-- Account events go to `audit_event` of migration 0006, with the organization set (ADR 0019).
