-- +goose Up
ALTER TABLE agent_tool_calls ALTER COLUMN duration_ms TYPE BIGINT;

-- +goose Down
ALTER TABLE agent_tool_calls ALTER COLUMN duration_ms TYPE INTEGER;
