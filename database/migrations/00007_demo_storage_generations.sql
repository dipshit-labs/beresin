-- +goose Up

ALTER TABLE public.workspaces
    ADD COLUMN demo_storage_generation UUID,
    ADD CONSTRAINT demo_storage_generation_scope CHECK (is_demo OR demo_storage_generation IS NULL);

CREATE TABLE public.demo_storage_cleanup (
    workspace_id UUID NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
    generation UUID NOT NULL,
    public_bucket BOOLEAN NOT NULL,
    private_bucket BOOLEAN NOT NULL,
    repeat_sweep BOOLEAN NOT NULL DEFAULT FALSE,
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, generation)
);

-- Reject demo file uploads written under legacy or retired prefixes once a
-- generation is active, including writes from pre-generation API replicas.
-- +goose StatementBegin
CREATE FUNCTION public.enforce_demo_storage_generation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_is_demo BOOLEAN;
    v_generation UUID;
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT is_demo, demo_storage_generation
        INTO v_is_demo, v_generation
        FROM public.workspaces
        WHERE id = NEW.workspace_id
        FOR KEY SHARE;
    ELSE
        SELECT is_demo, demo_storage_generation
        INTO v_is_demo, v_generation
        FROM public.workspaces
        WHERE id = NEW.workspace_id;
    END IF;

    IF v_is_demo AND v_generation IS NOT NULL THEN
        IF NOT (
            starts_with(NEW.storage_key, 'staging/demo/' || NEW.workspace_id || '/' || v_generation || '/') OR
            starts_with(NEW.storage_key, 'public/demo/' || NEW.workspace_id || '/' || v_generation || '/') OR
            starts_with(NEW.storage_key, 'private/demo/' || NEW.workspace_id || '/' || v_generation || '/')
        ) THEN
            RAISE EXCEPTION 'Demo file uploads must use the active demo storage generation prefix'
                USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER enforce_demo_storage_generation
BEFORE INSERT OR UPDATE OF workspace_id, storage_key ON public.file_uploads
FOR EACH ROW EXECUTE FUNCTION public.enforce_demo_storage_generation();

-- +goose Down

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.demo_storage_cleanup) THEN
        RAISE EXCEPTION 'Cannot roll back migration 00007 while public.demo_storage_cleanup contains pending retired demo storage generations; drain or reconcile them before dropping the ledger'
            USING ERRCODE = '23514';
    END IF;
END;
$$;
-- +goose StatementEnd

DROP TRIGGER enforce_demo_storage_generation ON public.file_uploads;
DROP FUNCTION public.enforce_demo_storage_generation();
DROP TABLE public.demo_storage_cleanup;
ALTER TABLE public.workspaces DROP CONSTRAINT demo_storage_generation_scope, DROP COLUMN demo_storage_generation;
