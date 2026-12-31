-- +goose Up

-- The immutable v2 command binds each snapshot to its run, Workspace,
-- Commission, Service revision and fixture generation. Fixture resets cascade
-- through the command, so old evidence cannot follow a reused fixture ID.
CREATE TABLE public.run_quote_calculations (
    id UUID PRIMARY KEY,
    command_id UUID NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 2 CHECK (schema_version = 2),
    snapshot JSONB NOT NULL CHECK (
        jsonb_typeof(snapshot) = 'object'
        AND (snapshot ->> 'calculationId' = id::text) IS TRUE
        AND (snapshot -> 'quoteRef' = jsonb_build_object('kind', 'QuoteCalculation', 'id', id)) IS TRUE
    ),
    FOREIGN KEY (command_id, schema_version) REFERENCES public.agent_commands (id, schema_version) ON DELETE CASCADE
);

CREATE INDEX run_quote_calculations_command_idx ON public.run_quote_calculations (command_id);

-- +goose StatementBegin
CREATE FUNCTION public.protect_run_quote_calculation() RETURNS trigger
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
    RAISE EXCEPTION 'Run Quote calculation snapshot is immutable' USING ERRCODE = '23514';
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER protect_run_quote_calculation
BEFORE UPDATE OR DELETE ON public.run_quote_calculations
FOR EACH ROW EXECUTE FUNCTION public.protect_run_quote_calculation();

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'beresin_api') THEN
        GRANT SELECT, INSERT ON public.run_quote_calculations TO beresin_api;
    END IF;
END;
$$;
-- +goose StatementEnd

-- +goose Down

LOCK TABLE public.run_quote_calculations IN ACCESS EXCLUSIVE MODE NOWAIT;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.run_quote_calculations) THEN
        RAISE EXCEPTION 'Cannot roll back migration 00017 while Run Quote calculation evidence is stored'
            USING ERRCODE = '23514';
    END IF;
END;
$$;
-- +goose StatementEnd

DROP TABLE public.run_quote_calculations;
DROP FUNCTION public.protect_run_quote_calculation();
