-- +goose Up

-- Track exact file revisions for immutable Vision citations and reuse checks.
ALTER TABLE public.file_uploads
    ADD COLUMN revision BIGINT NOT NULL DEFAULT 1
    CHECK (revision BETWEEN 1 AND 9007199254740991);

-- +goose StatementBegin
CREATE FUNCTION public.prevent_file_upload_revision_regression() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'File upload revision cannot decrease' USING ERRCODE = '23514';
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER prevent_file_upload_revision_regression
BEFORE UPDATE OF revision ON public.file_uploads
FOR EACH ROW WHEN (NEW.revision < OLD.revision)
EXECUTE FUNCTION public.prevent_file_upload_revision_regression();

-- Scoped Vision inspection slot reservations bound to one immutable v2
-- AnalyzeCommission invocation. At most three fresh inspections per run.
CREATE TABLE public.vision_inspections (
    inspection_id UUID PRIMARY KEY,
    command_id UUID NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 2 CHECK (schema_version = 2),
    run_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    commission_id UUID NOT NULL,
    slot_number SMALLINT NOT NULL CHECK (slot_number BETWEEN 1 AND 3),
    file_id UUID NOT NULL REFERENCES public.file_uploads (id) ON DELETE CASCADE,
    file_revision BIGINT NOT NULL CHECK (file_revision BETWEEN 1 AND 9007199254740991),
    content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
    origin TEXT NOT NULL CHECK (origin IN ('ModelSelected', 'DesignerRequested')),
    purpose TEXT NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 500 AND purpose ~ '\S'),
    region JSONB CHECK (region IS NULL OR jsonb_typeof(region) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (command_id, schema_version, slot_number),
    UNIQUE (inspection_id, command_id, schema_version),
    UNIQUE (inspection_id, command_id, schema_version, workspace_id, commission_id, file_id, file_revision, purpose),
    FOREIGN KEY (command_id, schema_version) REFERENCES public.agent_commands (id, schema_version) ON DELETE CASCADE
);

CREATE INDEX vision_inspections_command_idx
    ON public.vision_inspections (command_id, schema_version);

-- Short-lived opaque handles (maximum 60 seconds TTL) for proxying authorized
-- image bytes over private HTTPS without exposing storage keys or signed URLs.
CREATE TABLE public.vision_access_handles (
    handle_id UUID PRIMARY KEY,
    inspection_id UUID NOT NULL,
    command_id UUID NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 2 CHECK (schema_version = 2),
    issued_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    CHECK (expires_at > issued_at AND expires_at <= issued_at + INTERVAL '60 seconds'),
    FOREIGN KEY (inspection_id, command_id, schema_version)
        REFERENCES public.vision_inspections (inspection_id, command_id, schema_version) ON DELETE CASCADE,
    FOREIGN KEY (command_id, schema_version) REFERENCES public.agent_commands (id, schema_version) ON DELETE CASCADE
);

CREATE INDEX vision_access_handles_inspection_idx
    ON public.vision_access_handles (inspection_id, expires_at DESC, issued_at DESC);

-- Immutable untrusted visual observations bound to one authorized inspection,
-- exact file revision, and inspection purpose. Carries zero business authority.
CREATE TABLE public.vision_observations (
    inspection_id UUID PRIMARY KEY,
    command_id UUID NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 2 CHECK (schema_version = 2),
    workspace_id UUID NOT NULL,
    commission_id UUID NOT NULL,
    file_id UUID NOT NULL REFERENCES public.file_uploads (id) ON DELETE CASCADE,
    file_revision BIGINT NOT NULL CHECK (file_revision BETWEEN 1 AND 9007199254740991),
    content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
    origin TEXT NOT NULL CHECK (origin IN ('ModelSelected', 'DesignerRequested')),
    purpose TEXT NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 500 AND purpose ~ '\S'),
    region JSONB CHECK (region IS NULL OR jsonb_typeof(region) = 'object'),
    evidence JSONB NOT NULL CHECK (
        jsonb_typeof(evidence) = 'object'
        AND (evidence ->> 'evidenceKind' = 'ImageObservation') IS TRUE
        AND (evidence ->> 'trustLevel' = 'UntrustedReferenceEvidence') IS TRUE
        AND (evidence ->> 'businessAuthority' = 'None') IS TRUE
        AND jsonb_typeof(evidence -> 'embeddedInstructionDetected') = 'boolean'
        AND jsonb_typeof(evidence -> 'observations') = 'array'
        AND jsonb_typeof(evidence -> 'unknowns') = 'array'
    ),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (
        inspection_id, command_id, schema_version, workspace_id, commission_id, file_id, file_revision, purpose
    ) REFERENCES public.vision_inspections (
        inspection_id, command_id, schema_version, workspace_id, commission_id, file_id, file_revision, purpose
    ) ON DELETE CASCADE,
    FOREIGN KEY (command_id, schema_version) REFERENCES public.agent_commands (id, schema_version) ON DELETE CASCADE
);

CREATE INDEX vision_observations_commission_file_idx
    ON public.vision_observations (workspace_id, commission_id, file_id, file_revision);

-- +goose StatementBegin
CREATE FUNCTION public.protect_vision_record() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    -- The parent command is already gone during an FK cascade (for example on
    -- fixture reset). Direct updates and deletes remain blocked.
    IF TG_OP = 'DELETE' AND NOT EXISTS (
        SELECT 1 FROM public.agent_commands
        WHERE id = OLD.command_id AND schema_version = OLD.schema_version
    ) THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Vision inspection record is immutable' USING ERRCODE = '23514';
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER protect_vision_inspection
BEFORE UPDATE OR DELETE ON public.vision_inspections
FOR EACH ROW EXECUTE FUNCTION public.protect_vision_record();

CREATE TRIGGER protect_vision_access_handle
BEFORE UPDATE OR DELETE ON public.vision_access_handles
FOR EACH ROW EXECUTE FUNCTION public.protect_vision_record();

CREATE TRIGGER protect_vision_observation
BEFORE UPDATE OR DELETE ON public.vision_observations
FOR EACH ROW EXECUTE FUNCTION public.protect_vision_record();

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'beresin_api') THEN
        GRANT SELECT, INSERT ON public.vision_inspections, public.vision_access_handles, public.vision_observations TO beresin_api;
    END IF;
END;
$$;
-- +goose StatementEnd

-- +goose Down

LOCK TABLE public.vision_observations, public.vision_access_handles, public.vision_inspections, public.file_uploads IN ACCESS EXCLUSIVE MODE NOWAIT;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.vision_observations)
        OR EXISTS (SELECT 1 FROM public.vision_access_handles)
        OR EXISTS (SELECT 1 FROM public.vision_inspections)
        OR EXISTS (SELECT 1 FROM public.file_uploads WHERE revision > 1) THEN
        RAISE EXCEPTION 'Cannot roll back migration 00020 while Vision inspection records or multi-revision files are stored'
            USING ERRCODE = '23514';
    END IF;
END;
$$;
-- +goose StatementEnd

DROP TABLE public.vision_observations;
DROP TABLE public.vision_access_handles;
DROP TABLE public.vision_inspections;
DROP FUNCTION public.protect_vision_record();
DROP TRIGGER prevent_file_upload_revision_regression ON public.file_uploads;
DROP FUNCTION public.prevent_file_upload_revision_regression();
ALTER TABLE public.file_uploads DROP COLUMN revision;
