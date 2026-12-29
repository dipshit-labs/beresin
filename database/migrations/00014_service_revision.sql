-- +goose Up
-- The producer locks the current Service and rejects stale or future revisions.
ALTER TABLE public.services ADD COLUMN revision BIGINT NOT NULL DEFAULT 1
    CHECK (revision BETWEEN 1 AND 9007199254740991);

-- +goose StatementBegin
CREATE FUNCTION public.assign_service_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.revision := 1;
    ELSE
        NEW.revision := OLD.revision + 1;
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER assign_service_revision
BEFORE INSERT OR UPDATE ON public.services
FOR EACH ROW EXECUTE FUNCTION public.assign_service_revision();

-- Inherited policy changes also invalidate the ServicePolicy reference.
-- +goose StatementBegin
CREATE FUNCTION public.advance_inherited_service_revisions() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE public.services SET revision = revision + 1
    WHERE workspace_id = NEW.id AND policy_source = 'workspaceDefault';
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER advance_inherited_service_revisions
AFTER UPDATE ON public.workspaces
FOR EACH ROW WHEN (
    OLD.default_policy_included_revisions IS DISTINCT FROM NEW.default_policy_included_revisions
    OR OLD.default_policy_extra_revision_price IS DISTINCT FROM NEW.default_policy_extra_revision_price
    OR OLD.default_policy_terms IS DISTINCT FROM NEW.default_policy_terms
)
EXECUTE FUNCTION public.advance_inherited_service_revisions();

-- +goose Down
DROP TRIGGER advance_inherited_service_revisions ON public.workspaces;
DROP FUNCTION public.advance_inherited_service_revisions();
DROP TRIGGER assign_service_revision ON public.services;
DROP FUNCTION public.assign_service_revision();
ALTER TABLE public.services DROP COLUMN revision;
