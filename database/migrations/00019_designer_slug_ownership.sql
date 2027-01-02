-- +goose Up
ALTER TABLE public.workspaces
    ADD COLUMN profile_revision BIGINT NOT NULL DEFAULT 1
        CONSTRAINT workspaces_profile_revision_check CHECK (profile_revision BETWEEN 1 AND 9007199254740991),
    ADD COLUMN profile_published BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE public.workspace_slug_aliases (
    slug TEXT PRIMARY KEY CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(slug) <= 80),
    workspace_id UUID NOT NULL REFERENCES public.workspaces (id) ON DELETE RESTRICT,
    retired_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX workspace_slug_aliases_one_current
    ON public.workspace_slug_aliases (workspace_id) WHERE retired_at IS NULL;
CREATE INDEX workspace_slug_aliases_retired
    ON public.workspace_slug_aliases (workspace_id, retired_at, slug) WHERE retired_at IS NOT NULL;

INSERT INTO public.workspace_slug_aliases (slug, workspace_id)
SELECT designer_slug, id FROM public.workspaces;

-- A rename updates the Workspace row first, just like a new Workspace claim.
-- Check known foreign owners before changing the unique Workspace slug so
-- two Workspaces attempting to swap current slugs never wait on each other.
-- +goose StatementBegin
CREATE FUNCTION public.prepare_workspace_designer_slug()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.workspace_slug_aliases
        WHERE slug = NEW.designer_slug AND workspace_id <> NEW.id
    ) THEN
        RAISE EXCEPTION 'Designer slug is already reserved'
            USING ERRCODE = '23505', CONSTRAINT = 'workspace_slug_aliases_pkey';
    END IF;

    NEW.updated_at := clock_timestamp();
    NEW.profile_revision := OLD.profile_revision + 1;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- Keep older API and seed writers in the same namespace. Both insert and
-- rename take the Workspace slug key before claiming the permanent slug key.
-- +goose StatementBegin
CREATE FUNCTION public.sync_workspace_designer_slug()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        UPDATE public.workspace_slug_aliases SET retired_at = NEW.updated_at
        WHERE slug = OLD.designer_slug AND workspace_id = OLD.id;
    END IF;

    UPDATE public.workspace_slug_aliases SET retired_at = NULL
    WHERE slug = NEW.designer_slug AND workspace_id = NEW.id;

    IF NOT FOUND THEN
        INSERT INTO public.workspace_slug_aliases (slug, workspace_id)
        VALUES (NEW.designer_slug, NEW.id);
    END IF;

    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER workspace_slug_claim
    AFTER INSERT ON public.workspaces
    FOR EACH ROW EXECUTE FUNCTION public.sync_workspace_designer_slug();

CREATE TRIGGER workspace_slug_rename BEFORE UPDATE OF designer_slug ON public.workspaces
    FOR EACH ROW WHEN (OLD.designer_slug IS DISTINCT FROM NEW.designer_slug)
    EXECUTE FUNCTION public.prepare_workspace_designer_slug();

CREATE TRIGGER workspace_slug_sync_rename AFTER UPDATE OF designer_slug ON public.workspaces
    FOR EACH ROW WHEN (OLD.designer_slug IS DISTINCT FROM NEW.designer_slug)
    EXECUTE FUNCTION public.sync_workspace_designer_slug();

REVOKE ALL ON FUNCTION public.sync_workspace_designer_slug() FROM PUBLIC;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'beresin_api') THEN
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.workspace_slug_aliases FROM beresin_api;
        GRANT SELECT ON public.workspace_slug_aliases TO beresin_api;
    END IF;
END;
$$;
-- +goose StatementEnd

-- +goose Down
LOCK TABLE public.workspaces IN ACCESS EXCLUSIVE MODE NOWAIT;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.workspace_slug_aliases WHERE retired_at IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.workspaces WHERE profile_published OR profile_revision > 1) THEN
        RAISE EXCEPTION 'Cannot drop Designer slug ownership after a Profile change'
            USING ERRCODE = '23514',
                  HINT = 'Keep migration 00019 applied when rolling back the API binary.';
    END IF;
END;
$$;
-- +goose StatementEnd

DROP TRIGGER workspace_slug_sync_rename ON public.workspaces;
DROP TRIGGER workspace_slug_rename ON public.workspaces;
DROP TRIGGER workspace_slug_claim ON public.workspaces;
DROP FUNCTION public.sync_workspace_designer_slug();
DROP FUNCTION public.prepare_workspace_designer_slug();
DROP TABLE public.workspace_slug_aliases;
ALTER TABLE public.workspaces DROP COLUMN profile_published, DROP COLUMN profile_revision;
