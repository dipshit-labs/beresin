#!/bin/sh
set -eu

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  -v agent_password="${AGENT_DB_PASSWORD:-beresin_agent}" <<'EOSQL'
SELECT format('CREATE ROLE beresin_agent LOGIN PASSWORD %L', :'agent_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'beresin_agent')\gexec

SELECT format('ALTER ROLE beresin_agent WITH LOGIN PASSWORD %L', :'agent_password')\gexec
EOSQL
