-- +goose Up
CREATE TABLE public.brief_submission_keys (
    idempotency_key UUID PRIMARY KEY,
    commission_id UUID NOT NULL UNIQUE REFERENCES public.requests (commission_id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    request_hash BYTEA NOT NULL
);

-- +goose Down
DROP TABLE public.brief_submission_keys;
