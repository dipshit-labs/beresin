#!/bin/sh
set -eu

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  -v agent_password="${AGENT_DB_PASSWORD:-beresin_agent}" <<'EOSQL'
SELECT CASE
  WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'beresin_agent')
    THEN format('ALTER ROLE beresin_agent WITH LOGIN PASSWORD %L', :'agent_password')
  ELSE format('CREATE ROLE beresin_agent LOGIN PASSWORD %L', :'agent_password')
END\gexec
EOSQL
