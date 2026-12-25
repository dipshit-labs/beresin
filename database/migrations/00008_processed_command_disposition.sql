-- +goose Up

ALTER TABLE agent_workflow.processed_commands
    ADD COLUMN disposition TEXT
    CHECK (disposition IS NULL OR disposition IN ('Completed', 'ClarificationNeeded', 'Failed'));

-- +goose Down

ALTER TABLE agent_workflow.processed_commands
    DROP COLUMN disposition;
