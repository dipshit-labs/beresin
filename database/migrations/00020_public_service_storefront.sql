-- +goose Up

ALTER TABLE public.services
    ADD COLUMN published BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT services_archived_unpublished_check CHECK (archived_at IS NULL OR NOT published);

-- Preserve service_revision across publication and archive-only updates while keeping
-- authoring mutations (including v2 UpdateWorkspaceService intake_open edits and v1
-- Workspace default policy cascades) monotonically versioned.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.assign_service_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.revision := 1;
        RETURN NEW;
    END IF;

    IF OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL AND NEW.published = OLD.published THEN
        NEW.published := FALSE;
    END IF;

    IF (NEW.archived_at IS NOT NULL OR NEW.published IS DISTINCT FROM OLD.published)
       AND NEW.revision = OLD.revision
       AND NEW.workspace_id = OLD.workspace_id
       AND NEW.slug = OLD.slug
       AND NEW.title = OLD.title
       AND NEW.description = OLD.description
       AND NEW.intake_open = OLD.intake_open
       AND NEW.base_price = OLD.base_price
       AND NEW.estimated_turnaround_days IS NOT DISTINCT FROM OLD.estimated_turnaround_days
       AND NEW.authoring_schema_version = OLD.authoring_schema_version
       AND NEW.commercial_usage_fee_type IS NOT DISTINCT FROM OLD.commercial_usage_fee_type
       AND NEW.commercial_usage_fee_amount IS NOT DISTINCT FROM OLD.commercial_usage_fee_amount
       AND NEW.commercial_usage_fee_basis_points IS NOT DISTINCT FROM OLD.commercial_usage_fee_basis_points
       AND NEW.rush_fee_type IS NOT DISTINCT FROM OLD.rush_fee_type
       AND NEW.rush_fee_amount IS NOT DISTINCT FROM OLD.rush_fee_amount
       AND NEW.rush_fee_basis_points IS NOT DISTINCT FROM OLD.rush_fee_basis_points
       AND NEW.policy_source IS NOT DISTINCT FROM OLD.policy_source
       AND NEW.policy_included_revisions IS NOT DISTINCT FROM OLD.policy_included_revisions
       AND NEW.policy_extra_revision_price IS NOT DISTINCT FROM OLD.policy_extra_revision_price
       AND NEW.policy_terms IS NOT DISTINCT FROM OLD.policy_terms
       AND NEW.default_milestone_labels IS NOT DISTINCT FROM OLD.default_milestone_labels
    THEN
        NEW.revision := OLD.revision;
        RETURN NEW;
    END IF;

    NEW.revision := OLD.revision + 1;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

ALTER TABLE public.service_samples
    ADD COLUMN alt_text TEXT CHECK (
        alt_text IS NULL OR (char_length(alt_text) BETWEEN 1 AND 200 AND alt_text ~ '\S')
    );

CREATE TABLE public.profile_media (
    id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('avatar', 'portfolio')),
    file_name TEXT NOT NULL CHECK (
        char_length(file_name) BETWEEN 1 AND 255
        AND file_name ~ '\S'
        AND file_name !~ E'[/\\\\\\x00-\\x1f\\x7f]'
        AND file_name !~ '[\u0080-\u009f]'
        AND file_name !~ '^\s*\.\.?\s*$'
    ),
    content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
    size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 10000000),
    storage_key TEXT NOT NULL UNIQUE,
    is_public BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Completed', 'Claimed')),
    alt_text TEXT CHECK (
        alt_text IS NULL OR (char_length(alt_text) BETWEEN 1 AND 200 AND alt_text ~ '\S')
    ),
    attached_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (id, workspace_id)
);

CREATE INDEX profile_media_workspace_id_idx ON public.profile_media (workspace_id);

ALTER TABLE public.workspaces
    ADD COLUMN avatar_media_id UUID,
    ADD CONSTRAINT workspaces_avatar_media_fkey
        FOREIGN KEY (avatar_media_id, id)
        REFERENCES public.profile_media (id, workspace_id)
        ON DELETE RESTRICT;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'beresin_api') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.profile_media TO beresin_api;
    END IF;
END;
$$;
-- +goose StatementEnd

-- +goose Down

LOCK TABLE
    public.workspaces,
    public.services,
    public.service_samples,
    public.profile_media
IN ACCESS EXCLUSIVE MODE NOWAIT;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.services WHERE published)
       OR EXISTS (SELECT 1 FROM public.service_samples WHERE alt_text IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.workspaces WHERE avatar_media_id IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.profile_media)
    THEN
        RAISE EXCEPTION 'Cannot roll back migration 00020 while public storefront data exists'
            USING ERRCODE = '23514',
                  HINT = 'Keep migration 00020 applied when rolling back the API binary.';
    END IF;
END;
$$;
-- +goose StatementEnd

ALTER TABLE public.workspaces
    DROP CONSTRAINT workspaces_avatar_media_fkey,
    DROP COLUMN avatar_media_id;

DROP TABLE public.profile_media;

ALTER TABLE public.service_samples
    DROP COLUMN alt_text;

-- Restore migration 00016 trigger definition.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.assign_service_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.revision := 1;
        RETURN NEW;
    END IF;

    IF NEW.archived_at IS NOT NULL
       AND NEW.revision = OLD.revision
       AND NEW.workspace_id = OLD.workspace_id
       AND NEW.slug = OLD.slug
       AND NEW.title = OLD.title
       AND NEW.description = OLD.description
       AND NEW.intake_open = OLD.intake_open
       AND NEW.base_price = OLD.base_price
       AND NEW.estimated_turnaround_days IS NOT DISTINCT FROM OLD.estimated_turnaround_days
       AND NEW.authoring_schema_version = OLD.authoring_schema_version
       AND NEW.commercial_usage_fee_type IS NOT DISTINCT FROM OLD.commercial_usage_fee_type
       AND NEW.commercial_usage_fee_amount IS NOT DISTINCT FROM OLD.commercial_usage_fee_amount
       AND NEW.commercial_usage_fee_basis_points IS NOT DISTINCT FROM OLD.commercial_usage_fee_basis_points
       AND NEW.rush_fee_type IS NOT DISTINCT FROM OLD.rush_fee_type
       AND NEW.rush_fee_amount IS NOT DISTINCT FROM OLD.rush_fee_amount
       AND NEW.rush_fee_basis_points IS NOT DISTINCT FROM OLD.rush_fee_basis_points
       AND NEW.policy_source IS NOT DISTINCT FROM OLD.policy_source
       AND NEW.policy_included_revisions IS NOT DISTINCT FROM OLD.policy_included_revisions
       AND NEW.policy_extra_revision_price IS NOT DISTINCT FROM OLD.policy_extra_revision_price
       AND NEW.policy_terms IS NOT DISTINCT FROM OLD.policy_terms
       AND NEW.default_milestone_labels IS NOT DISTINCT FROM OLD.default_milestone_labels
    THEN
        NEW.revision := OLD.revision;
        RETURN NEW;
    END IF;

    NEW.revision := OLD.revision + 1;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

ALTER TABLE public.services
    DROP CONSTRAINT services_archived_unpublished_check,
    DROP COLUMN published;
