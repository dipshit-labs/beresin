import type { Kysely } from 'kysely'

import type { ActiveCommitment } from '../calculators/capacity.ts'
import type { CatalogAddOn } from '../calculators/quote.ts'
import type { WorkingSchedule } from '../calculators/working-hours.ts'
import type { FeeRule } from '../contracts/messages.ts'
import type {
  AgentDatabase,
  BriefAnswerRow,
  ClarificationAnswerRow,
  ClarificationQuestionRow,
} from './schema.ts'

import { InputUnavailableError } from '../errors/stage-errors.ts'

export interface CommissionScope {
  commissionId: string
  workspaceId: string
  runId: string
  briefVersion: number
  clarificationId?: string
  replyRevision?: number
}

export interface ScopedBriefAttachment {
  fileId: string
  fileName: string
  contentType: string
  sizeBytes: number
  position: number
}

export interface ScopedBrief {
  commissionId: string
  workspaceId: string
  serviceTitle: string
  version: number
  clientName: string
  description: string
  preferredDeadline: string | null
  budgetAmount: number | null
  budgetCurrency: string | null
  answers: BriefAnswerRow[]
  attachments: ScopedBriefAttachment[]
  submittedAt: string
}

export interface ScopedClarificationReply {
  clarificationId: string
  status: 'Pending' | 'Answered' | 'Bypassed'
  replyRevision: number
  questions: ClarificationQuestionRow[]
  answers: ClarificationAnswerRow[] | null
  answeredAt: string | null
}

export interface ScopedServicePolicy {
  policySource: 'workspaceDefault' | 'serviceSpecific'
  includedRevisions: number
  extraRevisionPrice: number | null
  terms: string
  defaultMilestoneLabels: string[]
}

export interface ScopedStructuredPricing {
  currency: string
  basePrice: number
  estimatedTurnaroundDays: number
  commercialUsageFee: FeeRule
  rushFee: FeeRule | null
  addOns: CatalogAddOn[]
}

export interface ScopedWorkingHours extends WorkingSchedule {
  capacitySoftLimit: number | null
}

function parseSafeNonNegativeInt(raw: string | number, label: string): number {
  const num = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new Error(`${label} must be a non-negative safe integer, got ${String(raw)}`)
  }
  return num
}

function parseNullableAmount(raw: string | number | null, label: string): number | null {
  return raw === null ? null : parseSafeNonNegativeInt(raw, label)
}

function toFeeRule(
  type: 'fixed' | 'percentage',
  amount: string | number | null,
  basisPoints: number | null,
  label: string,
): FeeRule {
  if (type === 'fixed') {
    if (amount === null) {
      throw new Error(`${label} fixed fee is missing amount`)
    }
    return { type: 'fixed', amount: parseSafeNonNegativeInt(amount, `${label}.amount`) }
  }
  if (basisPoints === null) {
    throw new Error(`${label} percentage fee is missing basisPoints`)
  }
  return { type: 'percentage', basisPoints }
}

/**
 * Parameterized, strictly scoped read-only repository for a single Commission run. Every query
 * derives scope from the validated command's (commissionId, workspaceId) and never accepts
 * caller-supplied entity IDs or raw SQL.
 */
export class ScopedCommissionRepository {
  readonly #db: Kysely<AgentDatabase>
  readonly #scope: CommissionScope

  constructor(db: Kysely<AgentDatabase>, scope: CommissionScope) {
    this.#db = db
    this.#scope = scope
  }

  #commissionQuery() {
    return this.#db
      .selectFrom('commissions as c')
      .where('c.id', '=', this.#scope.commissionId)
      .where('c.workspace_id', '=', this.#scope.workspaceId)
  }

  #workspaceQuery() {
    return this.#commissionQuery().innerJoin('workspaces as w', 'w.id', 'c.workspace_id')
  }

  #serviceQuery() {
    return this.#workspaceQuery().innerJoin('services as s', join =>
      join.onRef('s.id', '=', 'c.service_id').onRef('s.workspace_id', '=', 'c.workspace_id'),
    )
  }

  #clarificationQuery() {
    const { clarificationId, replyRevision } = this.#scope
    let query = this.#commissionQuery().innerJoin(
      'clarifications as cl',
      'cl.commission_id',
      'c.id',
    )
    if (clarificationId !== undefined) query = query.where('cl.id', '=', clarificationId)
    if (replyRevision !== undefined) query = query.where('cl.reply_revision', '=', replyRevision)
    return query
  }

  async verifyRunInput(): Promise<void> {
    const run = await this.#db
      .selectFrom('agent_runs')
      .select(['id'])
      .where('id', '=', this.#scope.runId)
      .where('commission_id', '=', this.#scope.commissionId)
      .where('workspace_id', '=', this.#scope.workspaceId)
      .where('brief_version', '=', this.#scope.briefVersion)
      .where('invalidated', '=', false)
      .executeTakeFirst()

    if (!run) {
      throw new InputUnavailableError(
        `Referenced agent run ${this.#scope.runId} does not match Commission/Workspace/Brief revision`,
      )
    }

    if (this.#scope.clarificationId !== undefined && this.#scope.replyRevision !== undefined) {
      const clarification = await this.#clarificationQuery().select('cl.id').executeTakeFirst()

      if (!clarification) {
        throw new InputUnavailableError(
          `Referenced Clarification reply ${this.#scope.clarificationId} rev ${this.#scope.replyRevision} does not belong to Commission`,
        )
      }
    }
  }

  async hasClarification(): Promise<boolean> {
    const row = await this.#commissionQuery()
      .innerJoin('clarifications as cl', 'cl.commission_id', 'c.id')
      .select('cl.id')
      .executeTakeFirst()
    return row !== undefined
  }

  async readBrief(): Promise<ScopedBrief | null> {
    const brief = await this.#commissionQuery()
      .innerJoin('agent_briefs as b', join =>
        join.onRef('b.commission_id', '=', 'c.id').onRef('b.workspace_id', '=', 'c.workspace_id'),
      )
      .select([
        'b.id',
        'b.commission_id as commissionId',
        'b.workspace_id as workspaceId',
        'b.version',
        'b.client_name as clientName',
        'b.description',
        'b.preferred_deadline as preferredDeadline',
        'b.budget_amount as budgetAmount',
        'b.budget_currency as budgetCurrency',
        'b.answers',
        'b.submitted_at as submittedAt',
        'c.service_title_snapshot as serviceTitle',
      ])
      .where('b.version', '=', this.#scope.briefVersion)
      .executeTakeFirst()

    if (!brief) return null

    const attachments = await this.#db
      .selectFrom('agent_brief_attachments')
      .select([
        'file_id as fileId',
        'file_name as fileName',
        'content_type as contentType',
        'size_bytes as sizeBytes',
        'position',
      ])
      .where('commission_id', '=', this.#scope.commissionId)
      .where('workspace_id', '=', this.#scope.workspaceId)
      .where('brief_id', '=', brief.id)
      .orderBy('position', 'asc')
      .execute()

    const { id: _id, submittedAt, budgetAmount, ...rest } = brief
    return {
      ...rest,
      attachments,
      budgetAmount: parseNullableAmount(budgetAmount, 'brief.budget_amount'),
      submittedAt: submittedAt.toISOString(),
    }
  }

  async readClarificationReply(): Promise<ScopedClarificationReply | null> {
    const row = await this.#clarificationQuery()
      .select([
        'cl.id as clarificationId',
        'cl.status',
        'cl.reply_revision as replyRevision',
        'cl.questions',
        'cl.answers',
        'cl.answered_at as answeredAt',
      ])
      .executeTakeFirst()
    if (!row) return null
    return { ...row, answeredAt: row.answeredAt?.toISOString() ?? null }
  }

  async readServicePolicy(): Promise<ScopedServicePolicy | null> {
    const row = await this.#serviceQuery()
      .select([
        's.policy_source',
        's.policy_included_revisions',
        's.policy_extra_revision_price',
        's.policy_terms',
        's.default_milestone_labels',
        'w.default_policy_included_revisions',
        'w.default_policy_extra_revision_price',
        'w.default_policy_terms',
      ])
      .executeTakeFirst()

    if (!row) return null

    const serviceSpecific = row.policy_source === 'serviceSpecific'
    return {
      defaultMilestoneLabels: row.default_milestone_labels,
      policySource: row.policy_source,
      terms: serviceSpecific ? (row.policy_terms ?? '') : row.default_policy_terms,
      extraRevisionPrice: serviceSpecific
        ? parseNullableAmount(row.policy_extra_revision_price, 'policy_extra_revision_price')
        : parseNullableAmount(
            row.default_policy_extra_revision_price,
            'default_policy_extra_revision_price',
          ),
      includedRevisions: serviceSpecific
        ? (row.policy_included_revisions ?? 0)
        : row.default_policy_included_revisions,
    }
  }

  async readStructuredPricing(): Promise<ScopedStructuredPricing | null> {
    const row = await this.#serviceQuery()
      .select([
        's.id as service_id',
        'w.currency',
        's.base_price',
        's.estimated_turnaround_days',
        's.commercial_usage_fee_type',
        's.commercial_usage_fee_amount',
        's.commercial_usage_fee_basis_points',
        's.rush_fee_type',
        's.rush_fee_amount',
        's.rush_fee_basis_points',
      ])
      .executeTakeFirst()

    if (!row) return null

    const addOnRows = await this.#db
      .selectFrom('service_add_ons')
      .select(['id', 'label', 'price'])
      .where('service_id', '=', row.service_id)
      .orderBy('position', 'asc')
      .execute()

    return {
      basePrice: parseSafeNonNegativeInt(row.base_price, 'service.base_price'),
      currency: row.currency,
      estimatedTurnaroundDays: row.estimated_turnaround_days,
      addOns: addOnRows.map(a => ({
        id: a.id,
        label: a.label,
        price: parseSafeNonNegativeInt(a.price, `addOn.${a.id}.price`),
      })),
      commercialUsageFee: toFeeRule(
        row.commercial_usage_fee_type,
        row.commercial_usage_fee_amount,
        row.commercial_usage_fee_basis_points,
        'commercialUsageFee',
      ),
      rushFee:
        row.rush_fee_type === null
          ? null
          : toFeeRule(row.rush_fee_type, row.rush_fee_amount, row.rush_fee_basis_points, 'rushFee'),
    }
  }

  async readWorkingHours(): Promise<ScopedWorkingHours | null> {
    return (
      (await this.#workspaceQuery()
        .select([
          'w.time_zone as timeZone',
          'w.working_hours as workingHours',
          'w.calendar_exceptions as calendarExceptions',
          'w.capacity_soft_limit as capacitySoftLimit',
        ])
        .executeTakeFirst()) ?? null
    )
  }

  async readWorkload(asOf: Date = new Date()): Promise<ActiveCommitment[]> {
    // Accepting a proposal locks its Hold and creates its Project in one transaction.
    return this.#db
      .with('workload_scope', () => this.#commissionQuery().select(['c.id', 'c.workspace_id']))
      .selectFrom('projects as p')
      .innerJoin('workload_scope as s', 's.workspace_id', 'p.workspace_id')
      .select(eb => [
        'p.commission_id as commissionId',
        eb.ref('p.start_date').$notNull().as('startDate'),
        eb.ref('p.delivery_date').$notNull().as('endDate'),
        eb.val<ActiveCommitment['kind']>('Project').as('kind'),
      ])
      .whereRef('p.commission_id', '!=', 's.id')
      .where('p.status', '!=', 'Completed')
      .where('p.start_date', 'is not', null)
      .where('p.delivery_date', 'is not', null)
      .unionAll(eb =>
        eb
          .selectFrom('holds as h')
          .innerJoin('workload_scope as s', 's.workspace_id', 'h.workspace_id')
          .select(eb => [
            'h.commission_id as commissionId',
            'h.start_date as startDate',
            'h.delivery_date as endDate',
            eb.val<ActiveCommitment['kind']>('Hold').as('kind'),
          ])
          .whereRef('h.commission_id', '!=', 's.id')
          .where('h.status', '=', 'Active')
          .where('h.expires_at', '>', asOf),
      )
      .execute()
  }
}

export type ResumeInputResolution =
  | { ok: true; scope: CommissionScope }
  | { briefVersion?: number; inactiveRun?: true; message: string; ok: false }

/**
 * Validates a ResumeCommissionAnalysis command against live agent_runs and clarifications rows,
 * deriving briefVersion from agent_runs rather than the command payload.
 */
export async function resolveResumeRunInput(
  db: Kysely<AgentDatabase>,
  command: {
    clarificationId: string
    commissionId: string
    replyRevision: number
    runId: string
    workspaceId: string
  },
): Promise<ResumeInputResolution> {
  const run = await db
    .selectFrom('agent_runs')
    .select(['brief_version', 'clarification_id', 'reply_revision', 'status', 'invalidated'])
    .where('id', '=', command.runId)
    .where('commission_id', '=', command.commissionId)
    .where('workspace_id', '=', command.workspaceId)
    .executeTakeFirst()

  if (!run) {
    return {
      message: `Referenced agent run ${command.runId} does not match Commission/Workspace`,
      ok: false,
    }
  }
  if (run.invalidated) {
    return {
      briefVersion: run.brief_version,
      message: `Referenced agent run ${command.runId} has been invalidated`,
      ok: false,
    }
  }
  if (
    run.clarification_id !== command.clarificationId ||
    run.reply_revision !== command.replyRevision
  ) {
    return {
      briefVersion: run.brief_version,
      message: `Referenced agent run ${command.runId} does not match Clarification reply revision`,
      ok: false,
    }
  }
  if (run.status !== 'Queued' && run.status !== 'Running') {
    return {
      briefVersion: run.brief_version,
      inactiveRun: true,
      message: `Referenced agent run ${command.runId} is no longer active (${run.status})`,
      ok: false,
    }
  }

  const clarification = await db
    .selectFrom('commissions as c')
    .innerJoin('clarifications as cl', 'cl.commission_id', 'c.id')
    .select('cl.id')
    .where('c.id', '=', command.commissionId)
    .where('c.workspace_id', '=', command.workspaceId)
    .where('cl.id', '=', command.clarificationId)
    .where('cl.run_id', '=', command.runId)
    .where('cl.reply_revision', '=', command.replyRevision)
    .where('cl.status', '=', 'Answered')
    .where('cl.answers', 'is not', null)
    .executeTakeFirst()

  if (!clarification) {
    return {
      briefVersion: run.brief_version,
      message: `Referenced Clarification reply ${command.clarificationId} rev ${command.replyRevision} is unavailable`,
      ok: false,
    }
  }

  return {
    ok: true,
    scope: {
      briefVersion: run.brief_version,
      clarificationId: command.clarificationId,
      commissionId: command.commissionId,
      replyRevision: command.replyRevision,
      runId: command.runId,
      workspaceId: command.workspaceId,
    },
  }
}
