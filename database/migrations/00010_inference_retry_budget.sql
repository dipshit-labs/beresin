-- +goose Up
-- Rollout order: apply this migration before deploying the updated agent worker
-- (which reads and writes agent_workflow.inference_retry_budgets).
-- Retire the updated worker before running Down.

CREATE TABLE agent_workflow.inference_retry_budgets (
    run_id UUID PRIMARY KEY,
    command_id UUID NOT NULL,
    commission_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    ledger JSONB NOT NULL,
    operations JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Blocked', 'Exhausted', 'Terminal')),
    terminal_failure_code TEXT,
    last_failure_reason TEXT CHECK (
        last_failure_reason IS NULL OR last_failure_reason IN (
            'Timeout',
            'ProviderUnavailable',
            'RateLimited',
            'InvalidStructuredOutput',
            'CorrectableGuardrailRejection'
        )
    ),
    recorded_outcome_command_id UUID,
    recorded_outcome JSONB CHECK (recorded_outcome IS NULL OR jsonb_typeof(recorded_outcome) = 'object'),
    active_operation_id UUID,
    active_attempt_id UUID,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (jsonb_typeof(ledger) = 'object'),
    CHECK (jsonb_typeof(ledger -> 'extraAttempts') = 'array'),
    CHECK (jsonb_array_length(ledger -> 'extraAttempts') <= 2),
    CHECK (jsonb_typeof(operations) = 'array'),
    CONSTRAINT inference_retry_budgets_run_fkey FOREIGN KEY (run_id) REFERENCES public.agent_runs (id)
        ON DELETE CASCADE NOT VALID
);

-- +goose Down
DROP TABLE IF EXISTS agent_workflow.inference_retry_budgets;
