-- +goose Up
-- Existing v2 session-only rows can keep a NULL email until explicitly provisioned.
ALTER TABLE accounts ADD COLUMN email TEXT UNIQUE;

CREATE TABLE account_password_methods (
    account_id UUID PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
    password_hash TEXT NOT NULL
);

CREATE TABLE account_email_tokens (
    token_hash TEXT PRIMARY KEY,
    account_id UUID NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('email_verification', 'password_reset')),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ
);

CREATE INDEX account_email_tokens_account_id_idx ON account_email_tokens (account_id);

-- Explicit v2 Client authority. Existing Guest Commissions keep a NULL Account ID.
ALTER TABLE commissions ADD COLUMN client_account_id UUID REFERENCES accounts (id) ON DELETE RESTRICT;
CREATE INDEX commissions_client_account_id_idx ON commissions (client_account_id) WHERE client_account_id IS NOT NULL;

-- +goose Down
-- Keep writes blocked between checking for stored data and dropping the schema.
-- Fail immediately on contention so in-flight writes can finish.
LOCK TABLE accounts, account_password_methods, account_email_tokens, commissions IN ACCESS EXCLUSIVE MODE NOWAIT;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM accounts WHERE email IS NOT NULL)
        OR EXISTS (SELECT 1 FROM account_password_methods)
        OR EXISTS (SELECT 1 FROM account_email_tokens)
        OR EXISTS (SELECT 1 FROM commissions WHERE client_account_id IS NOT NULL)
    THEN
        RAISE EXCEPTION 'Cannot roll back migration 00011 while Account entry or Commission ownership data exists'
            USING ERRCODE = '23514',
                HINT = 'Keep migration 00011 applied when rolling back the API binary.';
    END IF;
END;
$$;
-- +goose StatementEnd

DROP INDEX commissions_client_account_id_idx;
ALTER TABLE commissions DROP COLUMN client_account_id;
DROP TABLE account_email_tokens;
DROP TABLE account_password_methods;
ALTER TABLE accounts DROP COLUMN email;
