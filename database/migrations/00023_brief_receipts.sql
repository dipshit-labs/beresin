-- +goose Up
-- v2 forms can exceed the original three-question guest form.
ALTER TABLE public.briefs DROP CONSTRAINT briefs_answers_check,
    ADD CONSTRAINT briefs_answers_check CHECK (jsonb_typeof(answers) = 'array');

-- Bind the private receipt to the original request. Never persist submitted claim tokens.
CREATE TABLE public.brief_receipts (
    commission_id UUID PRIMARY KEY REFERENCES public.requests(commission_id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES public.accounts(id),
    service_id UUID NOT NULL REFERENCES public.services(id),
    idempotency_key UUID NOT NULL,
    body_digest BYTEA NOT NULL CHECK (octet_length(body_digest) = 32),
    selections JSONB NOT NULL,
    estimate JSONB NOT NULL,
    UNIQUE (account_id, service_id, idempotency_key)
);

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'beresin_api') THEN
        GRANT SELECT, INSERT ON public.brief_receipts TO beresin_api;
        REVOKE UPDATE, DELETE ON public.brief_receipts FROM beresin_api;
    END IF;
END;
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE public.brief_receipts;
ALTER TABLE public.briefs DROP CONSTRAINT briefs_answers_check,
    ADD CONSTRAINT briefs_answers_check CHECK (jsonb_typeof(answers) = 'array' AND jsonb_array_length(answers) <= 3);
