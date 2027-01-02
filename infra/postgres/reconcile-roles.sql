\getenv api_password API_DB_PASSWORD
\getenv agent_password AGENT_DB_PASSWORD

BEGIN;

DO $$
BEGIN
    IF current_user IN ('beresin_api', 'beresin_agent') THEN
        RAISE EXCEPTION 'Role reconciliation requires a separate database owner';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'beresin_api') THEN
        CREATE ROLE beresin_api;
    END IF;
END
$$;

ALTER ROLE beresin_api WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'api_password';
ALTER ROLE beresin_agent WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'agent_password';

SELECT format('GRANT CONNECT ON DATABASE %I TO beresin_api', current_database()) \gexec
GRANT USAGE ON SCHEMA public, agent_workflow TO beresin_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO beresin_api;
REVOKE ALL ON public.goose_db_version FROM beresin_api;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO beresin_api;
SELECT to_regclass('public.analysis_queue_generations') IS NOT NULL AS has_analysis_queue_generations \gset
\if :has_analysis_queue_generations
REVOKE INSERT, UPDATE, DELETE ON public.analysis_queue_generations FROM beresin_api;
GRANT UPDATE (fixture_generation) ON public.analysis_queue_generations TO beresin_api;
GRANT EXECUTE ON FUNCTION public.lock_analysis_queue_generation(TEXT, BIGINT) TO beresin_api;
\endif
SELECT to_regclass('public.brief_evidence_revisions') IS NOT NULL AS has_brief_evidence_revisions \gset
\if :has_brief_evidence_revisions
REVOKE INSERT, UPDATE, DELETE ON public.brief_evidence_revisions FROM beresin_api;
\endif
SELECT to_regclass('public.agent_v2_tool_calls') IS NOT NULL AS has_agent_v2_tool_calls \gset
\if :has_agent_v2_tool_calls
REVOKE UPDATE, DELETE ON public.agent_v2_tool_calls FROM beresin_api;
\endif
SELECT to_regclass('public.service_authoring_revisions') IS NOT NULL AS has_service_authoring_revisions \gset
\if :has_service_authoring_revisions
REVOKE UPDATE, DELETE ON public.service_authoring_revisions FROM beresin_api;
\endif
SELECT to_regclass('public.commission_service_bases') IS NOT NULL AS has_commission_service_bases \gset
\if :has_commission_service_bases
REVOKE DELETE ON public.commission_service_bases FROM beresin_api;
\endif
SELECT to_regclass('public.run_quote_calculations') IS NOT NULL AS has_run_quote_calculations \gset
\if :has_run_quote_calculations
REVOKE UPDATE, DELETE, TRUNCATE ON public.run_quote_calculations FROM beresin_api;
\endif
SELECT to_regclass('public.run_schedule_calculations') IS NOT NULL AS has_run_schedule_calculations \gset
\if :has_run_schedule_calculations
REVOKE UPDATE, DELETE, TRUNCATE ON public.run_schedule_calculations FROM beresin_api;
\endif
SELECT to_regclass('public.project_work_schedules') IS NOT NULL AS has_project_work_schedules \gset
\if :has_project_work_schedules
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.project_work_schedules FROM beresin_api;
\endif
SELECT to_regclass('public.workspace_calendar_items') IS NOT NULL AS has_workspace_calendar_items \gset
\if :has_workspace_calendar_items
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.workspace_calendar_items FROM beresin_api;
\endif
SELECT to_regclass('public.workspace_slug_aliases') IS NOT NULL AS has_workspace_slug_aliases \gset
\if :has_workspace_slug_aliases
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.workspace_slug_aliases FROM beresin_api;
\endif
SELECT to_regclass('public.vision_inspections') IS NOT NULL AS has_vision_inspections \gset
\if :has_vision_inspections
REVOKE UPDATE, DELETE, TRUNCATE ON public.vision_inspections FROM beresin_api;
\endif
SELECT to_regclass('public.vision_access_handles') IS NOT NULL AS has_vision_access_handles \gset
\if :has_vision_access_handles
REVOKE UPDATE, DELETE, TRUNCATE ON public.vision_access_handles FROM beresin_api;
\endif
SELECT to_regclass('public.vision_observations') IS NOT NULL AS has_vision_observations \gset
\if :has_vision_observations
REVOKE UPDATE, DELETE, TRUNCATE ON public.vision_observations FROM beresin_api;
\endif
GRANT SELECT, DELETE ON agent_workflow.processed_commands TO beresin_api;
GRANT SELECT, INSERT, DELETE ON agent_workflow.workflow_checkpoints TO beresin_api;

COMMIT;
