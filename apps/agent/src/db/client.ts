import type { AgentDatabase } from './schema.ts'

import { Kysely, PostgresDialect } from 'kysely'
import pg from 'pg'

export const AGENT_ROLE_NAME = 'beresin_agent'

const PG_DATE_OID = 1082
const PG_CONNECTION_TIMEOUT_MS = 5_000
const PG_STATEMENT_TIMEOUT_MS = 10_000

/**
 * Creates a pg.Pool with custom DATE parsing so PostgreSQL DATE values remain exact 'YYYY-MM-DD'
 * strings instead of shifting across host time zones.
 */
export function createAgentPool(connectionString: string, maxConnections = 5): pg.Pool {
  const customTypes: pg.CustomTypesConfig = {
    getTypeParser(oid, format) {
      if (oid === PG_DATE_OID) {
        return (raw: string) => raw
      }
      return pg.types.getTypeParser(oid, format)
    },
  }

  return new pg.Pool({
    connectionString,
    connectionTimeoutMillis: PG_CONNECTION_TIMEOUT_MS,
    max: maxConnections,
    statement_timeout: PG_STATEMENT_TIMEOUT_MS,
    types: customTypes,
  })
}

export function createAgentDb(pool: pg.Pool): Kysely<AgentDatabase> {
  return new Kysely<AgentDatabase>({
    dialect: new PostgresDialect({ pool }),
  })
}

/**
 * Refuses to operate unless the database session is authenticated strictly as beresin_agent.
 */
export async function assertAgentRole(pool: pg.Pool): Promise<void> {
  const result = await pool.query<{ current_user: string }>('SELECT current_user')
  const currentUser = result.rows[0]?.current_user
  if (currentUser !== AGENT_ROLE_NAME) {
    throw new Error(`Expected database role ${AGENT_ROLE_NAME}, got ${currentUser ?? '<unknown>'}`)
  }
}
