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

-- +goose Down

DROP TABLE public.demo_storage_cleanup;
ALTER TABLE public.workspaces DROP CONSTRAINT demo_storage_generation_scope, DROP COLUMN demo_storage_generation;
