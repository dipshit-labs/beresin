-- +goose Up
-- Rollout order: apply this migration before deploying the updated agent worker
-- (which reads and writes disposition). Retire the updated worker before running Down.

ALTER TABLE agent_workflow.processed_commands
    ADD COLUMN disposition TEXT
    CHECK (disposition IS NULL OR disposition IN ('Completed', 'ClarificationNeeded', 'Failed'));

-- +goose Down

ALTER TABLE agent_workflow.processed_commands
    DROP COLUMN disposition;
