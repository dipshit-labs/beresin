-- +goose Up

-- Extend public.services so v2 authored Services share Service identity, slug uniqueness,
-- and monotonic revision enforcement (migration 00014) while keeping v1 services and
-- deployed v1 worker column types (estimated_turnaround_days INTEGER) completely intact.
ALTER TABLE public.services
    ADD COLUMN authoring_schema_version SMALLINT NOT NULL DEFAULT 1
        CONSTRAINT services_authoring_schema_version_check CHECK (authoring_schema_version IN (1, 2)),
    ALTER COLUMN estimated_turnaround_days DROP NOT NULL,
    ALTER COLUMN commercial_usage_fee_type DROP NOT NULL,
    ALTER COLUMN policy_source DROP NOT NULL,
    ADD CONSTRAINT services_authoring_turnaround_check CHECK (
        (authoring_schema_version = 1 AND estimated_turnaround_days IS NOT NULL AND estimated_turnaround_days >= 1)
        OR (authoring_schema_version = 2 AND estimated_turnaround_days IS NULL)
    ),
    ADD CONSTRAINT services_base_price_safe_check
        CHECK (base_price BETWEEN 0 AND 9007199254740991);

-- Drop the two unnamed v1 table-level CHECK constraints on commercial_usage_fee_type and
-- policy_source so v2 rows do not carry hard-coded v1 fee or policy columns.
-- +goose StatementBegin
DO $$
DECLARE
    constraint_name TEXT;
BEGIN
    FOR constraint_name IN
        SELECT c.conname
        FROM pg_catalog.pg_constraint c
        JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public'
          AND t.relname = 'services'
          AND c.contype = 'c'
          AND (
              (pg_catalog.pg_get_constraintdef(c.oid) LIKE '%commercial_usage_fee_type = ''fixed''%'
               AND pg_catalog.pg_get_constraintdef(c.oid) LIKE '%commercial_usage_fee_basis_points IS NULL%')
              OR (pg_catalog.pg_get_constraintdef(c.oid) LIKE '%policy_source = ''workspaceDefault''%'
                  AND pg_catalog.pg_get_constraintdef(c.oid) LIKE '%policy_source = ''serviceSpecific''%')
          )
    LOOP
        EXECUTE format('ALTER TABLE public.services DROP CONSTRAINT %I', constraint_name);
    END LOOP;
END;
$$;
-- +goose StatementEnd

ALTER TABLE public.services
    ADD CONSTRAINT services_authoring_commercial_fee_check CHECK (
        (
            (authoring_schema_version = 1 AND commercial_usage_fee_type IS NOT NULL AND (
                (commercial_usage_fee_type = 'fixed' AND commercial_usage_fee_amount IS NOT NULL AND commercial_usage_fee_basis_points IS NULL)
                OR (commercial_usage_fee_type = 'percentage' AND commercial_usage_fee_basis_points IS NOT NULL AND commercial_usage_fee_amount IS NULL)
            ))
            OR (
                authoring_schema_version = 2
                AND commercial_usage_fee_type IS NULL
                AND commercial_usage_fee_amount IS NULL
                AND commercial_usage_fee_basis_points IS NULL
                AND rush_fee_type IS NULL
                AND rush_fee_amount IS NULL
                AND rush_fee_basis_points IS NULL
            )
        ) IS TRUE
    ),
    ADD CONSTRAINT services_authoring_policy_source_check CHECK (
        (
            (authoring_schema_version = 1 AND policy_source IS NOT NULL AND (
                (policy_source = 'workspaceDefault' AND policy_included_revisions IS NULL AND policy_extra_revision_price IS NULL AND policy_terms IS NULL)
                OR (policy_source = 'serviceSpecific' AND policy_included_revisions IS NOT NULL AND policy_terms IS NOT NULL)
            ))
            OR (
                authoring_schema_version = 2
                AND policy_source IS NULL
                AND policy_included_revisions IS NULL
                AND policy_extra_revision_price IS NULL
                AND policy_terms IS NULL
            )
        ) IS TRUE
    );

-- Isolate archive-only metadata updates from the monotonic Service revision bump.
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

-- Filter v1 Workspace default cascade to v1 Services only.
-- Keep archived inherited v1 Services included because v1 Services lack immutable
-- revision snapshots and pending v2 analysis runs read live workspaces.default_policy_*
-- using services.revision for StaleInput detection.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.advance_inherited_service_revisions() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE public.services SET revision = revision + 1
    WHERE workspace_id = NEW.id
      AND authoring_schema_version = 1
      AND policy_source = 'workspaceDefault';
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- Versioned v2 Workspace default Service Policy.
CREATE TABLE public.workspace_default_policies (
    workspace_id UUID PRIMARY KEY REFERENCES public.workspaces (id) ON DELETE CASCADE,
    policy_id UUID NOT NULL UNIQUE,
    policy_revision BIGINT NOT NULL DEFAULT 1 CHECK (policy_revision BETWEEN 1 AND 9007199254740991),
    public_designer_name TEXT NOT NULL CHECK (char_length(public_designer_name) BETWEEN 1 AND 120 AND public_designer_name ~ '\S'),
    included_revision_count INTEGER NOT NULL CHECK (included_revision_count BETWEEN 0 AND 999),
    offered_usage_rights TEXT NOT NULL CHECK (char_length(offered_usage_rights) BETWEEN 1 AND 500 AND offered_usage_rights ~ '\S'),
    terms_document JSONB NOT NULL CHECK (jsonb_typeof(terms_document) = 'object'),
    private_policy_guidance TEXT CHECK (
        private_policy_guidance IS NULL
        OR (char_length(private_policy_guidance) BETWEEN 1 AND 4000 AND private_policy_guidance ~ '\S')
    ),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- +goose StatementBegin
CREATE FUNCTION public.assign_workspace_default_policy_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.policy_revision := 1;
        RETURN NEW;
    END IF;
    IF NEW.policy_id <> OLD.policy_id THEN
        RAISE EXCEPTION 'Workspace default policy identity is immutable' USING ERRCODE = '23514';
    END IF;
    NEW.policy_revision := OLD.policy_revision + 1;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER assign_workspace_default_policy_revision
BEFORE INSERT OR UPDATE ON public.workspace_default_policies
FOR EACH ROW EXECUTE FUNCTION public.assign_workspace_default_policy_revision();

-- Live v2 Service authoring configuration and per-field inheritance tracking.
CREATE TABLE public.service_authoring_configs (
    service_id UUID PRIMARY KEY REFERENCES public.services (id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
    base_estimated_turnaround_working_days BIGINT NOT NULL CHECK (base_estimated_turnaround_working_days BETWEEN 1 AND 9007199254740991),
    service_override_policy_revision BIGINT NOT NULL DEFAULT 0 CHECK (service_override_policy_revision BETWEEN 0 AND 9007199254740991),
    inherit_included_revision_count BOOLEAN NOT NULL,
    inherit_offered_usage_rights BOOLEAN NOT NULL,
    inherit_terms_document BOOLEAN NOT NULL,
    inherit_private_policy_guidance BOOLEAN NOT NULL,
    add_on_groups JSONB NOT NULL CHECK (jsonb_typeof(add_on_groups) = 'array'),
    policy_configuration JSONB NOT NULL CHECK (jsonb_typeof(policy_configuration) = 'object'),
    service_agent_guidance TEXT CHECK (
        service_agent_guidance IS NULL
        OR (char_length(service_agent_guidance) BETWEEN 1 AND 4000 AND service_agent_guidance ~ '\S')
    ),
    request_form_config JSONB NOT NULL CHECK (jsonb_typeof(request_form_config) = 'object'),
    CHECK (
        (inherit_included_revision_count AND inherit_offered_usage_rights AND inherit_terms_document AND inherit_private_policy_guidance)
        OR service_override_policy_revision >= 1
    )
);

CREATE INDEX service_authoring_configs_workspace_id_idx
    ON public.service_authoring_configs (workspace_id);

-- Immutable (service_id, service_revision) snapshots for historical reads and bound Commissions.
CREATE TABLE public.service_authoring_revisions (
    service_id UUID NOT NULL REFERENCES public.services (id) ON DELETE CASCADE,
    service_revision BIGINT NOT NULL CHECK (service_revision BETWEEN 1 AND 9007199254740991),
    workspace_id UUID NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
    slug TEXT NOT NULL CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(slug) <= 80),
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120 AND name ~ '\S'),
    summary TEXT NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 500 AND summary ~ '\S'),
    service_intake_open BOOLEAN NOT NULL,
    public_designer_name TEXT NOT NULL CHECK (char_length(public_designer_name) BETWEEN 1 AND 120 AND public_designer_name ~ '\S'),
    base_price_currency CHAR(3) NOT NULL CHECK (base_price_currency ~ '^[A-Z]{3}$'),
    base_price_amount BIGINT NOT NULL CHECK (base_price_amount BETWEEN 0 AND 9007199254740991),
    base_estimated_turnaround_working_days BIGINT NOT NULL CHECK (base_estimated_turnaround_working_days BETWEEN 1 AND 9007199254740991),
    pricing_basis JSONB NOT NULL CHECK (jsonb_typeof(pricing_basis) = 'object'),
    policy_configuration JSONB NOT NULL CHECK (jsonb_typeof(policy_configuration) = 'object'),
    effective_policy JSONB NOT NULL CHECK (jsonb_typeof(effective_policy) = 'object'),
    service_agent_guidance TEXT CHECK (
        service_agent_guidance IS NULL
        OR (char_length(service_agent_guidance) BETWEEN 1 AND 4000 AND service_agent_guidance ~ '\S')
    ),
    request_form JSONB NOT NULL CHECK (jsonb_typeof(request_form) = 'object'),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (service_id, service_revision)
);

CREATE INDEX service_authoring_revisions_workspace_service_idx
    ON public.service_authoring_revisions (workspace_id, service_id, service_revision DESC);

-- +goose StatementBegin
CREATE FUNCTION public.prevent_service_authoring_revision_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Service authoring revision snapshot is immutable' USING ERRCODE = '23514';
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER prevent_service_authoring_revision_update
BEFORE UPDATE ON public.service_authoring_revisions
FOR EACH ROW EXECUTE FUNCTION public.prevent_service_authoring_revision_update();

-- Immutable submitted Service revision basis and explicit active basis per Commission.
CREATE TABLE public.commission_service_bases (
    commission_id UUID PRIMARY KEY REFERENCES public.commissions (id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
    service_id UUID NOT NULL,
    submitted_service_revision BIGINT NOT NULL CHECK (submitted_service_revision BETWEEN 1 AND 9007199254740991),
    active_service_revision BIGINT NOT NULL CHECK (active_service_revision BETWEEN 1 AND 9007199254740991),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CHECK (active_service_revision >= submitted_service_revision),
    FOREIGN KEY (service_id, submitted_service_revision)
        REFERENCES public.service_authoring_revisions (service_id, service_revision) ON DELETE RESTRICT,
    FOREIGN KEY (service_id, active_service_revision)
        REFERENCES public.service_authoring_revisions (service_id, service_revision) ON DELETE RESTRICT
);

CREATE INDEX commission_service_bases_service_idx
    ON public.commission_service_bases (service_id, active_service_revision);

-- +goose StatementBegin
CREATE FUNCTION public.prevent_commission_submitted_basis_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.commission_id <> OLD.commission_id
       OR NEW.workspace_id <> OLD.workspace_id
       OR NEW.service_id <> OLD.service_id
       OR NEW.submitted_service_revision <> OLD.submitted_service_revision
       OR NEW.active_service_revision < OLD.active_service_revision
    THEN
        RAISE EXCEPTION 'Commission submitted Service basis is immutable and active basis cannot move backwards'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER prevent_commission_submitted_basis_mutation
BEFORE UPDATE ON public.commission_service_bases
FOR EACH ROW EXECUTE FUNCTION public.prevent_commission_submitted_basis_mutation();

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'beresin_api') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_default_policies TO beresin_api;
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.service_authoring_configs TO beresin_api;
        GRANT SELECT, INSERT ON public.service_authoring_revisions TO beresin_api;
        GRANT SELECT, INSERT, UPDATE ON public.commission_service_bases TO beresin_api;
    END IF;
END;
$$;
-- +goose StatementEnd

-- +goose Down

LOCK TABLE
    public.commission_service_bases,
    public.service_authoring_revisions,
    public.service_authoring_configs,
    public.workspace_default_policies,
    public.services
IN ACCESS EXCLUSIVE MODE NOWAIT;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.commission_service_bases)
        OR EXISTS (SELECT 1 FROM public.service_authoring_revisions)
        OR EXISTS (SELECT 1 FROM public.service_authoring_configs)
        OR EXISTS (SELECT 1 FROM public.workspace_default_policies)
        OR EXISTS (SELECT 1 FROM public.services WHERE authoring_schema_version = 2)
    THEN
        RAISE EXCEPTION 'Cannot roll back migration 00016 while v2 Service authoring data exists'
            USING ERRCODE = '23514',
                HINT = 'Keep migration 00016 and v2-aware v1 filters applied while v2 Services exist.';
    END IF;
END;
$$;
-- +goose StatementEnd

DROP TRIGGER prevent_commission_submitted_basis_mutation ON public.commission_service_bases;
DROP FUNCTION public.prevent_commission_submitted_basis_mutation();
DROP TABLE public.commission_service_bases;

DROP TRIGGER prevent_service_authoring_revision_update ON public.service_authoring_revisions;
DROP FUNCTION public.prevent_service_authoring_revision_update();
DROP TABLE public.service_authoring_revisions;

DROP TABLE public.service_authoring_configs;

DROP TRIGGER assign_workspace_default_policy_revision ON public.workspace_default_policies;
DROP FUNCTION public.assign_workspace_default_policy_revision();
DROP TABLE public.workspace_default_policies;

-- Restore migration 00014 trigger definitions.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.assign_service_revision() RETURNS trigger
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

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.advance_inherited_service_revisions() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE public.services SET revision = revision + 1
    WHERE workspace_id = NEW.id AND policy_source = 'workspaceDefault';
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

ALTER TABLE public.services
    DROP CONSTRAINT services_authoring_commercial_fee_check,
    DROP CONSTRAINT services_authoring_policy_source_check,
    DROP CONSTRAINT services_authoring_turnaround_check,
    DROP CONSTRAINT services_base_price_safe_check,
    DROP CONSTRAINT services_authoring_schema_version_check,
    DROP COLUMN authoring_schema_version,
    ALTER COLUMN estimated_turnaround_days SET NOT NULL,
    ALTER COLUMN commercial_usage_fee_type SET NOT NULL,
    ALTER COLUMN policy_source SET NOT NULL,
    ADD CHECK (
        (commercial_usage_fee_type = 'fixed' AND commercial_usage_fee_amount IS NOT NULL AND commercial_usage_fee_basis_points IS NULL)
        OR (commercial_usage_fee_type = 'percentage' AND commercial_usage_fee_basis_points IS NOT NULL AND commercial_usage_fee_amount IS NULL)
    ),
    ADD CHECK (
        (policy_source = 'workspaceDefault' AND policy_included_revisions IS NULL AND policy_extra_revision_price IS NULL AND policy_terms IS NULL)
        OR (policy_source = 'serviceSpecific' AND policy_included_revisions IS NOT NULL AND policy_terms IS NOT NULL)
    );
