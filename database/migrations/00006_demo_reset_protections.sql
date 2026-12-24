-- +goose Up

-- +goose StatementBegin
CREATE FUNCTION public.protect_demo_designer_credentials() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.is_demo_locked THEN
        IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'The demo Designer account cannot be deleted' USING ERRCODE = '23514';
        END IF;
        IF NEW.email IS DISTINCT FROM OLD.email OR
           NEW.password_hash IS DISTINCT FROM OLD.password_hash OR
           NOT NEW.is_demo_locked THEN
            RAISE EXCEPTION 'The demo Designer credentials are locked' USING ERRCODE = '23514';
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER protect_demo_designer_credentials
BEFORE UPDATE OF email, password_hash, is_demo_locked OR DELETE ON public.designers
FOR EACH ROW EXECUTE FUNCTION public.protect_demo_designer_credentials();

-- Discard in-flight workflow writes for runs and commands removed by reset.
-- Retain existing rows during upgrade, including any legacy orphaned rows.
ALTER TABLE agent_workflow.workflow_checkpoints
    ADD CONSTRAINT workflow_checkpoints_run_fkey FOREIGN KEY (run_id) REFERENCES public.agent_runs (id)
    ON DELETE CASCADE NOT VALID;

ALTER TABLE agent_workflow.processed_commands
    ADD CONSTRAINT processed_commands_command_fkey FOREIGN KEY (command_id) REFERENCES public.agent_commands (id)
    ON DELETE CASCADE NOT VALID;

-- +goose Down

ALTER TABLE agent_workflow.processed_commands DROP CONSTRAINT processed_commands_command_fkey;
ALTER TABLE agent_workflow.workflow_checkpoints DROP CONSTRAINT workflow_checkpoints_run_fkey;
DROP TRIGGER protect_demo_designer_credentials ON public.designers;
DROP FUNCTION public.protect_demo_designer_credentials();
