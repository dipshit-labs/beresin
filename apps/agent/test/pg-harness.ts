import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

import { AGENT_ROLE_NAME, createAgentPool } from '../src/db/client.ts'

const AGENT_ROLE_PROVISION_LOCK_ID = '7492816350123456'

const migrationsDir = fileURLToPath(new URL('../../../database/migrations', import.meta.url))

export interface IsolatedAgentTestEnv {
  databaseUrl: string
  agentDatabaseUrl: string
  adminPool: pg.Pool
  agentPool: pg.Pool
  cleanup: () => Promise<void>
}

export function resolveTestAdminDatabaseUrl(): string | undefined {
  return process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || undefined
}

function replaceDatabaseName(rawUrl: string, dbName: string): string {
  const parsed = new URL(rawUrl)
  parsed.pathname = `/${dbName}`
  return parsed.toString()
}

function buildAgentDatabaseUrl(dbUrl: string, password: string): string {
  const parsed = new URL(dbUrl)
  parsed.username = AGENT_ROLE_NAME
  parsed.password = password
  return parsed.toString()
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`
}

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

/**
 * Extracts the SQL body between `-- +goose Up` and `-- +goose Down`, stripping goose
 * statement-block markers so Node can apply shared migrations directly without requiring the Go
 * binary.
 */
function extractGooseUpSql(sql: string): string {
  const upMarker = '-- +goose Up'
  const downMarker = '-- +goose Down'
  const upIdx = sql.indexOf(upMarker)
  if (upIdx === -1) {
    throw new Error('Migration file is missing -- +goose Up marker')
  }
  const downIdx = sql.indexOf(downMarker, upIdx)
  const slice =
    downIdx === -1
      ? sql.slice(upIdx + upMarker.length)
      : sql.slice(upIdx + upMarker.length, downIdx)
  return slice
    .replaceAll('-- +goose StatementBegin', '')
    .replaceAll('-- +goose StatementEnd', '')
    .trim()
}

async function provisionPasswordlessAgentRole(
  adminUrl: string,
  agentPassword: string,
): Promise<boolean> {
  const client = new pg.Client({ connectionString: adminUrl })
  await client.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [AGENT_ROLE_PROVISION_LOCK_ID])

    let passwordIsNull = false
    try {
      const check = await client.query<{ password_is_null: boolean }>(
        'SELECT rolpassword IS NULL AS password_is_null FROM pg_authid WHERE rolname = $1',
        [AGENT_ROLE_NAME],
      )
      passwordIsNull = check.rows[0]?.password_is_null ?? false
    } catch (err) {
      const pgCode = (err as { code?: string }).code
      if (pgCode === '42501') {
        await client.query('ROLLBACK')
        return false
      }
      throw err
    }

    if (passwordIsNull) {
      await client.query(
        `ALTER ROLE ${quoteIdentifier(AGENT_ROLE_NAME)} WITH LOGIN PASSWORD ${quoteLiteral(agentPassword)}`,
      )
    }

    await client.query('COMMIT')
    return true
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw err
  } finally {
    await client.end()
  }
}

async function openAgentPoolWithFallback(
  dbUrl: string,
  adminUrl: string,
): Promise<{ agentDatabaseUrl: string; pool: pg.Pool }> {
  const agentPassword = process.env.AGENT_DB_PASSWORD || 'beresin_agent'
  const agentDatabaseUrl = buildAgentDatabaseUrl(dbUrl, agentPassword)

  const connectOnce = async (): Promise<pg.Pool> => {
    const pool = createAgentPool(agentDatabaseUrl)
    try {
      await pool.query('SELECT 1')
      return pool
    } catch (err) {
      await pool.end().catch(() => undefined)
      throw err
    }
  }

  try {
    return { agentDatabaseUrl, pool: await connectOnce() }
  } catch (err) {
    const pgCode = (err as { code?: string }).code
    if (pgCode === '28P01') {
      const shouldRetry = await provisionPasswordlessAgentRole(adminUrl, agentPassword)
      if (shouldRetry) {
        return { agentDatabaseUrl, pool: await connectOnce() }
      }
    }
    throw err
  }
}

export async function createIsolatedAgentTestEnv(): Promise<IsolatedAgentTestEnv> {
  const adminUrl = resolveTestAdminDatabaseUrl()
  if (!adminUrl) {
    throw new Error(
      'TEST_DATABASE_URL or DATABASE_URL must be set for PostgreSQL integration tests',
    )
  }

  const dbName = `beresin_agent_test_${randomBytes(6).toString('hex')}`
  const bootstrap = new pg.Client({ connectionString: adminUrl })
  try {
    await bootstrap.connect()
    await bootstrap.query(`CREATE DATABASE ${quoteIdentifier(dbName)}`)
  } catch (err) {
    await bootstrap.end().catch(() => undefined)
    throw err
  }

  let adminPool: pg.Pool | undefined
  let agentPool: pg.Pool | undefined
  const cleanup = async (): Promise<void> => {
    await agentPool?.end().catch(() => undefined)
    await adminPool?.end().catch(() => undefined)

    const dropClient = new pg.Client({ connectionString: adminUrl })
    try {
      await dropClient.connect()
      await dropClient.query(
        'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
        [dbName],
      )
      await dropClient.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(dbName)}`)
    } finally {
      await dropClient.end()
    }
  }

  try {
    await bootstrap.end()
    const databaseUrl = replaceDatabaseName(adminUrl, dbName)
    adminPool = createAgentPool(databaseUrl)

    const migrationFiles = ['00001_mvp_schema.sql', '00002_agent_role_permissions.sql']
    for (const file of migrationFiles) {
      const raw = readFileSync(resolve(migrationsDir, file), 'utf8')
      const upSql = extractGooseUpSql(raw)
      await adminPool.query(upSql)
    }

    const agent = await openAgentPoolWithFallback(databaseUrl, adminUrl)
    agentPool = agent.pool
    return {
      adminPool,
      agentDatabaseUrl: agent.agentDatabaseUrl,
      agentPool,
      cleanup,
      databaseUrl,
    }
  } catch (err) {
    await cleanup().catch(() => undefined)
    throw err
  }
}
