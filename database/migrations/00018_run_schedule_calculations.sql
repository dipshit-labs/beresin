-- +goose Up

-- Private Work Schedule periods for active Projects. When absent for a Project,
-- scheduling falls back to the Project's current Agreement Dates.
CREATE TABLE public.project_work_schedules (
    project_id UUID PRIMARY KEY REFERENCES public.projects (id) ON DELETE CASCADE,
    periods JSONB NOT NULL CHECK (
        jsonb_typeof(periods) = 'array'
        AND jsonb_array_length(periods) >= 1
    )
);

-- Workspace-scoped external work and reminder periods for deterministic Capacity
-- calculations. Reminders are always excluded from Capacity counts.
CREATE TABLE public.workspace_calendar_items (
    id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
    item_kind TEXT NOT NULL CHECK (item_kind IN ('external_work', 'reminder')),
    periods JSONB NOT NULL CHECK (
        jsonb_typeof(periods) = 'array'
        AND jsonb_array_length(periods) >= 1
    )
);

CREATE INDEX workspace_calendar_items_workspace_idx ON public.workspace_calendar_items (workspace_id);

-- The immutable v2 command binds each snapshot to its run, Workspace,
-- Commission, Service revision and fixture generation. Fixture resets cascade
-- through the command, so old evidence cannot follow a reused fixture ID.
CREATE TABLE public.run_schedule_calculations (
    id UUID PRIMARY KEY,
    command_id UUID NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 2 CHECK (schema_version = 2),
    snapshot JSONB NOT NULL CHECK (
        jsonb_typeof(snapshot) = 'object'
        AND (snapshot ->> 'calculationId' = id::text) IS TRUE
        AND (snapshot -> 'scheduleRef' = jsonb_build_object('kind', 'ScheduleCalculation', 'id', id)) IS TRUE
        AND (snapshot ->> 'commitment' = 'schedule_evaluation_only') IS TRUE
        AND (snapshot -> 'proposalMutated' = 'false'::jsonb) IS TRUE
        AND (snapshot -> 'holdMutated' = 'false'::jsonb) IS TRUE
        AND (snapshot -> 'projectMutated' = 'false'::jsonb) IS TRUE
        AND (snapshot -> 'snapshotImmutable' = 'true'::jsonb) IS TRUE
        AND (snapshot -> 'redactedForCommissionOnly' = 'true'::jsonb) IS TRUE
    ),
    FOREIGN KEY (command_id, schema_version) REFERENCES public.agent_commands (id, schema_version) ON DELETE CASCADE
);

CREATE INDEX run_schedule_calculations_command_idx ON public.run_schedule_calculations (command_id);

-- +goose StatementBegin
CREATE FUNCTION public.protect_run_schedule_calculation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    -- The parent is already gone during an FK cascade. A direct delete
    -- remains blocked even after an older reconciler grants table privileges.
    IF TG_OP = 'DELETE' AND NOT EXISTS (
        SELECT 1 FROM public.agent_commands
        WHERE id = OLD.command_id AND schema_version = OLD.schema_version
    ) THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Run Schedule calculation snapshot is immutable' USING ERRCODE = '23514';
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER protect_run_schedule_calculation
BEFORE UPDATE OR DELETE ON public.run_schedule_calculations
FOR EACH ROW EXECUTE FUNCTION public.protect_run_schedule_calculation();

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'beresin_api') THEN
        GRANT SELECT ON public.project_work_schedules, public.workspace_calendar_items TO beresin_api;
        GRANT SELECT, INSERT ON public.run_schedule_calculations TO beresin_api;
    END IF;
END;
$$;
-- +goose StatementEnd

-- +goose Down

LOCK TABLE public.run_schedule_calculations, public.project_work_schedules, public.workspace_calendar_items IN ACCESS EXCLUSIVE MODE NOWAIT;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.run_schedule_calculations)
        OR EXISTS (SELECT 1 FROM public.project_work_schedules)
        OR EXISTS (SELECT 1 FROM public.workspace_calendar_items) THEN
        RAISE EXCEPTION 'Cannot roll back migration 00018 while scheduling workload or calculation evidence is stored'
            USING ERRCODE = '23514';
    END IF;
END;
$$;
-- +goose StatementEnd

DROP TABLE public.run_schedule_calculations;
DROP FUNCTION public.protect_run_schedule_calculation();
DROP TABLE public.workspace_calendar_items;
DROP TABLE public.project_work_schedules;
