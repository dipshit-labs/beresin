-- +goose Up

-- Dedicated safe activity table for v2 CommissionToolCallRecorded events.
-- Keeps v1 agent_tool_calls isolated and enforces strict v2 safe-summary bounds.
CREATE TABLE public.agent_v2_tool_calls (
    id UUID PRIMARY KEY,
    run_id UUID NOT NULL REFERENCES public.agent_runs (id) ON DELETE CASCADE,
    command_id UUID NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 2 CHECK (schema_version = 2),
    sequence INTEGER NOT NULL CHECK (sequence >= 1),
    tool TEXT NOT NULL CHECK (tool ~ '^[A-Za-z][A-Za-z0-9_]{0,63}$'),
    origin TEXT NOT NULL CHECK (origin IN ('Model', 'Preload', 'Application')),
    status TEXT NOT NULL CHECK (status IN ('Succeeded', 'Failed')),
    duration_ms BIGINT NOT NULL CHECK (duration_ms >= 0 AND duration_ms <= 9007199254740991),
    summary JSONB NOT NULL CHECK (
        jsonb_typeof(summary) = 'object'
        AND NOT public.analysis_queue_has_private_metadata(summary)
        AND summary ->> 'kind' IN ('SourceRead', 'Calculation', 'NoResult')
    ),
    warnings JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings) = 'array'),
    recorded_at TIMESTAMPTZ NOT NULL,
    UNIQUE (run_id, sequence),
    CONSTRAINT agent_v2_tool_calls_command_version_fkey
        FOREIGN KEY (command_id, schema_version) REFERENCES public.agent_commands (id, schema_version) ON DELETE CASCADE
);

CREATE INDEX agent_v2_tool_calls_run_recorded_idx
    ON public.agent_v2_tool_calls (run_id, recorded_at, sequence);

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'beresin_api') THEN
        GRANT SELECT, INSERT ON public.agent_v2_tool_calls TO beresin_api;
    END IF;
END;
$$;
-- +goose StatementEnd

-- +goose Down

LOCK TABLE public.agent_v2_tool_calls IN ACCESS EXCLUSIVE MODE NOWAIT;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.agent_v2_tool_calls) THEN
        RAISE EXCEPTION 'Cannot roll back migration 00015 while v2 tool call activity is stored'
            USING ERRCODE = '23514';
    END IF;
END;
$$;
-- +goose StatementEnd

DROP TABLE public.agent_v2_tool_calls;
