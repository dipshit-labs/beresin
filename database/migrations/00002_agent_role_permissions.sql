-- +goose Up

-- +goose StatementBegin
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'beresin_agent') THEN
        CREATE ROLE beresin_agent LOGIN;
    END IF;
EXCEPTION
    WHEN duplicate_object OR unique_violation THEN
        NULL;
END
$$;
-- +goose StatementEnd

-- +goose StatementBegin
DO $$
BEGIN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO beresin_agent', current_database());
END
$$;
-- +goose StatementEnd

-- Lock down public schema for beresin_agent without altering unrelated PUBLIC privileges.
REVOKE CREATE ON SCHEMA public FROM beresin_agent;
GRANT USAGE ON SCHEMA public TO beresin_agent;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM beresin_agent;

-- Approved read-only business tables and PII-filtered views (ADR 0004).
GRANT SELECT ON
    public.workspaces,
    public.services,
    public.service_add_ons,
    public.service_brief_questions,
    public.commissions,
    public.clarifications,
    public.projects,
    public.holds,
    public.agent_runs,
    public.agent_briefs,
    public.agent_brief_attachments
TO beresin_agent;

-- Scoped PostgreSQL queue grants (ADR 0005):
-- Worker claims/updates only claim and status columns on commands, and inserts only producer-owned columns on events.
GRANT SELECT ON public.agent_commands TO beresin_agent;
GRANT UPDATE (status, attempts, available_at, claimed_by, lease_expires_at, last_error, updated_at, completed_at)
    ON public.agent_commands TO beresin_agent;
GRANT SELECT ON public.agent_events TO beresin_agent;
GRANT INSERT (id, event_type, schema_version, command_id, run_id, commission_id, workspace_id, payload, occurred_at)
    ON public.agent_events TO beresin_agent;

-- Worker-owned workflow state schema (checkpoints, command deduplication, Mastra storage).
GRANT USAGE, CREATE ON SCHEMA agent_workflow TO beresin_agent;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA agent_workflow TO beresin_agent;
ALTER DEFAULT PRIVILEGES IN SCHEMA agent_workflow
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO beresin_agent;
ALTER DEFAULT PRIVILEGES IN SCHEMA agent_workflow
    GRANT USAGE, SELECT ON SEQUENCES TO beresin_agent;

-- +goose Down

ALTER DEFAULT PRIVILEGES IN SCHEMA agent_workflow
    REVOKE USAGE, SELECT ON SEQUENCES FROM beresin_agent;
ALTER DEFAULT PRIVILEGES IN SCHEMA agent_workflow
    REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM beresin_agent;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA agent_workflow FROM beresin_agent;
REVOKE USAGE, CREATE ON SCHEMA agent_workflow FROM beresin_agent;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM beresin_agent;
REVOKE USAGE ON SCHEMA public FROM beresin_agent;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'beresin_agent') THEN
        EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM beresin_agent', current_database());
    END IF;
END
$$;
-- +goose StatementEnd
