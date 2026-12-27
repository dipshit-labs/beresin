-- +goose Up
-- Apply before deploying the v2 session reader. The v1 tables remain independent.

CREATE TABLE accounts (
    id UUID PRIMARY KEY,
    email_verified BOOLEAN NOT NULL DEFAULT FALSE
);

-- Record personal Workspace ownership for v2 independently of v1 Designers.
CREATE TABLE account_workspaces (
    id UUID PRIMARY KEY,
    account_id UUID NOT NULL UNIQUE REFERENCES accounts (id) ON DELETE RESTRICT
);

CREATE TABLE account_sessions (
    id UUID PRIMARY KEY,
    account_id UUID NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ
);

CREATE INDEX account_sessions_account_id_idx ON account_sessions (account_id);

-- +goose Down
-- Roll back the v2 session reader before removing its tables.

DROP TABLE account_sessions;
DROP TABLE account_workspaces;
DROP TABLE accounts;
