-- +goose Up
CREATE TABLE public.requests (
    commission_id UUID PRIMARY KEY REFERENCES public.commissions (id) ON DELETE CASCADE,
    submitted_at TIMESTAMPTZ NOT NULL
);

INSERT INTO public.requests (commission_id, submitted_at)
SELECT commission_id, submitted_at FROM public.briefs;

-- +goose Down
DROP TABLE public.requests;
