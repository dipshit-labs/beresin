-- +goose Up

-- Snapshot only evidence this tool may return. No file, contact, or credential fields.
CREATE TABLE public.brief_evidence_revisions (
    brief_id UUID NOT NULL REFERENCES public.briefs (id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision > 0),
    preferred_deadline DATE,
    budget_amount BIGINT,
    budget_currency CHAR(3),
    description_block_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    description_passage TEXT NOT NULL CHECK (char_length(description_passage) > 0),
    PRIMARY KEY (brief_id, revision)
);

-- +goose StatementBegin
CREATE FUNCTION public.capture_brief_evidence_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    INSERT INTO public.brief_evidence_revisions (
        brief_id, revision, preferred_deadline, budget_amount, budget_currency, description_passage
    ) VALUES (NEW.id, NEW.version, NEW.preferred_deadline, NEW.budget_amount, NEW.budget_currency, NEW.description);
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- Existing API replicas still insert into briefs via their restricted role.
-- The trigger stores the snapshot as its owner without granting direct writes.
REVOKE ALL ON FUNCTION public.capture_brief_evidence_revision() FROM PUBLIC;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'beresin_api') THEN
        GRANT SELECT ON public.brief_evidence_revisions TO beresin_api;
    END IF;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER capture_initial_brief_evidence
AFTER INSERT ON public.briefs
FOR EACH ROW EXECUTE FUNCTION public.capture_brief_evidence_revision();

CREATE TRIGGER capture_new_brief_evidence_revision
AFTER UPDATE OF version ON public.briefs
FOR EACH ROW WHEN (NEW.version <> OLD.version)
EXECUTE FUNCTION public.capture_brief_evidence_revision();

INSERT INTO public.brief_evidence_revisions (
    brief_id, revision, preferred_deadline, budget_amount, budget_currency, description_passage
)
SELECT id, version, preferred_deadline, budget_amount, budget_currency, description
FROM public.briefs;

-- +goose StatementBegin
CREATE FUNCTION public.prevent_brief_evidence_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Brief evidence revision is immutable' USING ERRCODE = '23514';
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER prevent_brief_evidence_update
BEFORE UPDATE ON public.brief_evidence_revisions
FOR EACH ROW EXECUTE FUNCTION public.prevent_brief_evidence_update();

-- +goose Down

-- Reapplying this migration would generate new Block IDs for the same Brief
-- revisions. Do not invalidate the evidence bound by committed v2 invocations.
-- +goose StatementBegin
DO $$
BEGIN
    LOCK TABLE public.agent_commands IN SHARE MODE;
    IF EXISTS (SELECT 1 FROM public.agent_commands WHERE schema_version = 2) THEN
        RAISE EXCEPTION 'Cannot discard Brief evidence while committed v2 invocations remain' USING ERRCODE = '23514';
    END IF;
END;
$$;
-- +goose StatementEnd

DROP TRIGGER capture_new_brief_evidence_revision ON public.briefs;
DROP TRIGGER capture_initial_brief_evidence ON public.briefs;
DROP FUNCTION public.capture_brief_evidence_revision();
DROP TABLE public.brief_evidence_revisions;
DROP FUNCTION public.prevent_brief_evidence_update();
