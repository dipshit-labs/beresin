-- +goose Up

-- Reset control data lives outside the fixtures. No deployment is registered here.
CREATE TABLE public.analysis_queue_generations (
    deployment TEXT PRIMARY KEY CHECK (deployment <> '' AND deployment = btrim(deployment)),
    fixture_generation BIGINT NOT NULL CHECK (fixture_generation > 0),
    -- Changing the generation takes a key-changing row lock.
    UNIQUE (deployment, fixture_generation)
);

-- +goose StatementBegin
CREATE FUNCTION public.prevent_analysis_queue_generation_reuse() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Analysis queue generation cannot move backwards or change deployment' USING ERRCODE = '23514';
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER prevent_analysis_queue_generation_reuse
BEFORE UPDATE ON public.analysis_queue_generations
FOR EACH ROW WHEN (NEW.deployment <> OLD.deployment OR NEW.fixture_generation < OLD.fixture_generation)
EXECUTE FUNCTION public.prevent_analysis_queue_generation_reuse();

-- Admission and effects must call this inside the transaction that uses the
-- result. Reset takes FOR UPDATE on the same deployment row before fixture work.
-- +goose StatementBegin
CREATE FUNCTION public.lock_analysis_queue_generation(expected_deployment TEXT, expected_generation BIGINT)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.analysis_queue_generations
        WHERE deployment = expected_deployment AND fixture_generation = expected_generation
        FOR KEY SHARE
    );
$$;
-- +goose StatementEnd

REVOKE ALL ON FUNCTION public.lock_analysis_queue_generation(TEXT, BIGINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_analysis_queue_generation(TEXT, BIGINT) TO beresin_agent;

-- Keep private storage fields out of the message at any nesting level.
-- Canonical JSON schemas still validate the rest of the wire payload.
-- +goose StatementBegin
CREATE FUNCTION public.analysis_queue_has_private_metadata(message JSONB) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog
AS $$
    SELECT jsonb_path_exists(message, 'strict $.** ? (@.type() == "object").keyvalue() ? (
        @.key == "deployment" || @.key == "fixtureGeneration" || @.key == "fixture_generation" ||
        @.key == "mode" || @.key == "persistedMode" || @.key == "persisted_mode"
    )');
$$;
-- +goose StatementEnd

ALTER TABLE public.agent_commands
    DROP CONSTRAINT agent_commands_schema_version_check,
    ADD COLUMN persisted_mode TEXT,
    ADD COLUMN deployment TEXT,
    ADD COLUMN fixture_generation BIGINT,
    ADD CONSTRAINT agent_commands_id_schema_version_key UNIQUE (id, schema_version),
    ADD CONSTRAINT agent_commands_version_binding_check CHECK (
        (schema_version = 1 AND persisted_mode IS NULL AND deployment IS NULL AND fixture_generation IS NULL)
        OR (
            schema_version = 2 AND command_type = 'AnalyzeCommission'
            AND (persisted_mode = 'CommissionAgent') IS TRUE
            AND (deployment <> '' AND deployment = btrim(deployment) AND fixture_generation > 0) IS TRUE
            AND (
                NOT public.analysis_queue_has_private_metadata(payload)
                AND payload -> 'schemaVersion' = '2'::jsonb
                AND payload ->> 'commandId' = id::text
                AND payload #>> '{input,runId}' = run_id::text
                AND payload #>> '{input,commissionId}' = commission_id::text
                AND payload #>> '{input,workspaceId}' = workspace_id::text
            ) IS TRUE
        )
    );

-- A v2 command is an immutable invocation. A legacy row cannot become one.
-- +goose StatementBegin
CREATE FUNCTION public.prevent_analysis_queue_rebinding() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'v2 Analysis Run queue binding is immutable' USING ERRCODE = '23514';
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER prevent_analysis_queue_command_rebinding
BEFORE UPDATE OF id, command_type, schema_version, run_id, commission_id, workspace_id, persisted_mode, deployment, fixture_generation, payload
ON public.agent_commands
FOR EACH ROW WHEN (OLD.schema_version = 2 OR NEW.schema_version = 2)
EXECUTE FUNCTION public.prevent_analysis_queue_rebinding();

ALTER TABLE public.agent_events
    DROP CONSTRAINT agent_events_schema_version_check,
    DROP CONSTRAINT agent_events_command_id_fkey,
    ADD COLUMN deployment TEXT,
    ADD COLUMN fixture_generation BIGINT,
    ADD CONSTRAINT agent_events_command_version_fkey
        FOREIGN KEY (command_id, schema_version) REFERENCES public.agent_commands (id, schema_version) ON DELETE CASCADE,
    ADD CONSTRAINT agent_events_version_binding_check CHECK (
        (schema_version = 1 AND deployment IS NULL AND fixture_generation IS NULL)
        OR (
            schema_version = 2
            AND (deployment <> '' AND deployment = btrim(deployment) AND fixture_generation > 0) IS TRUE
            AND (
                NOT public.analysis_queue_has_private_metadata(payload)
                AND payload -> 'schemaVersion' = '2'::jsonb
                AND payload ->> 'eventId' = id::text
                AND payload ->> 'commandId' = command_id::text
                AND payload ->> 'type' = event_type
            ) IS TRUE
        )
    );

-- v2 events must carry the invocation's complete binding, including ordered
-- RunInput arrays. The worker and Go still validate JSON against the wire schema.
-- +goose StatementBegin
CREATE FUNCTION public.check_analysis_queue_event_binding() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
    IF NOT public.lock_analysis_queue_generation(NEW.deployment, NEW.fixture_generation) THEN
        RAISE EXCEPTION 'v2 Analysis Run event requires an active queue generation' USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.agent_commands AS c
        WHERE c.id = NEW.command_id AND c.schema_version = 2
          AND c.run_id = NEW.run_id AND c.commission_id = NEW.commission_id AND c.workspace_id = NEW.workspace_id
          AND c.deployment = NEW.deployment AND c.fixture_generation = NEW.fixture_generation
          AND c.payload -> 'input' = NEW.payload -> 'input'
    ) THEN
        RAISE EXCEPTION 'v2 Analysis Run event does not match the queue invocation' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER check_analysis_queue_event_binding
BEFORE INSERT ON public.agent_events
FOR EACH ROW WHEN (NEW.schema_version = 2)
EXECUTE FUNCTION public.check_analysis_queue_event_binding();

CREATE TRIGGER prevent_analysis_queue_event_rebinding
BEFORE UPDATE OF id, event_type, schema_version, command_id, run_id, commission_id, workspace_id, deployment, fixture_generation, payload, occurred_at
ON public.agent_events
FOR EACH ROW WHEN (OLD.schema_version = 2 OR NEW.schema_version = 2)
EXECUTE FUNCTION public.prevent_analysis_queue_rebinding();

GRANT INSERT (deployment, fixture_generation) ON public.agent_events TO beresin_agent;

-- +goose Down

-- Exclude writes between inspecting the data and dropping the private binding.
LOCK TABLE public.analysis_queue_generations, public.agent_commands, public.agent_events IN ACCESS EXCLUSIVE MODE NOWAIT;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.analysis_queue_generations)
        OR EXISTS (SELECT 1 FROM public.agent_commands WHERE schema_version = 2)
        OR EXISTS (SELECT 1 FROM public.agent_events WHERE schema_version = 2) THEN
        RAISE EXCEPTION 'Cannot roll back migration 00012 while v2 queue records or deployment generations are stored'
            USING ERRCODE = '23514';
    END IF;
END;
$$;
-- +goose StatementEnd

DROP TRIGGER check_analysis_queue_event_binding ON public.agent_events;
DROP FUNCTION public.check_analysis_queue_event_binding();
DROP TRIGGER prevent_analysis_queue_event_rebinding ON public.agent_events;
DROP TRIGGER prevent_analysis_queue_command_rebinding ON public.agent_commands;
DROP FUNCTION public.prevent_analysis_queue_rebinding();
DROP FUNCTION public.lock_analysis_queue_generation(TEXT, BIGINT);
DROP TABLE public.analysis_queue_generations;
DROP FUNCTION public.prevent_analysis_queue_generation_reuse();

ALTER TABLE public.agent_events
    DROP CONSTRAINT agent_events_command_version_fkey,
    DROP CONSTRAINT agent_events_version_binding_check,
    DROP COLUMN deployment,
    DROP COLUMN fixture_generation,
    ADD CONSTRAINT agent_events_schema_version_check CHECK (schema_version = 1),
    ADD CONSTRAINT agent_events_command_id_fkey
        FOREIGN KEY (command_id) REFERENCES public.agent_commands (id) ON DELETE CASCADE;

ALTER TABLE public.agent_commands
    DROP CONSTRAINT agent_commands_id_schema_version_key,
    DROP CONSTRAINT agent_commands_version_binding_check,
    DROP COLUMN persisted_mode,
    DROP COLUMN deployment,
    DROP COLUMN fixture_generation,
    ADD CONSTRAINT agent_commands_schema_version_check CHECK (schema_version = 1);

DROP FUNCTION public.analysis_queue_has_private_metadata(JSONB);
