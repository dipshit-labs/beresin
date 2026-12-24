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

import { InputUnavailableError } from '../errors.ts'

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

  get scope(): CommissionScope {
    return this.#scope
  }

  async #verifyCommissionRow() {
    return this.#db
      .selectFrom('commissions')
      .select(['id', 'workspace_id', 'service_id', 'service_title_snapshot'])
      .where('id', '=', this.#scope.commissionId)
      .where('workspace_id', '=', this.#scope.workspaceId)
      .executeTakeFirst()
  }

  async verifyRunInput(): Promise<void> {
    const run = await this.#db
      .selectFrom('agent_runs')
      .select(['id'])
      .where('id', '=', this.#scope.runId)
      .where('commission_id', '=', this.#scope.commissionId)
      .where('workspace_id', '=', this.#scope.workspaceId)
      .where('brief_version', '=', this.#scope.briefVersion)
      .executeTakeFirst()

    if (!run) {
      throw new InputUnavailableError(
        `Referenced agent run ${this.#scope.runId} does not match Commission/Workspace/Brief revision`,
      )
    }

    if (this.#scope.clarificationId !== undefined && this.#scope.replyRevision !== undefined) {
      const clarification = await this.#db
        .selectFrom('clarifications as cl')
        .innerJoin('commissions as c', 'c.id', 'cl.commission_id')
        .select(['cl.id'])
        .where('cl.id', '=', this.#scope.clarificationId)
        .where('cl.commission_id', '=', this.#scope.commissionId)
        .where('c.workspace_id', '=', this.#scope.workspaceId)
        .where('cl.reply_revision', '=', this.#scope.replyRevision)
        .executeTakeFirst()

      if (!clarification) {
        throw new InputUnavailableError(
          `Referenced Clarification reply ${this.#scope.clarificationId} rev ${this.#scope.replyRevision} does not belong to Commission`,
        )
      }
    }
  }

  async readBrief(): Promise<ScopedBrief | null> {
    const commission = await this.#verifyCommissionRow()
    if (!commission) return null

    const brief = await this.#db
      .selectFrom('agent_briefs')
      .select([
        'id',
        'commission_id',
        'workspace_id',
        'version',
        'client_name',
        'description',
        'preferred_deadline',
        'budget_amount',
        'budget_currency',
        'answers',
        'submitted_at',
      ])
      .where('commission_id', '=', this.#scope.commissionId)
      .where('workspace_id', '=', this.#scope.workspaceId)
      .where('version', '=', this.#scope.briefVersion)
      .executeTakeFirst()

    if (!brief) return null

    const attachmentRows = await this.#db
      .selectFrom('agent_brief_attachments')
      .select(['file_id', 'file_name', 'content_type', 'size_bytes', 'position'])
      .where('commission_id', '=', this.#scope.commissionId)
      .where('workspace_id', '=', this.#scope.workspaceId)
      .where('brief_id', '=', brief.id)
      .orderBy('position', 'asc')
      .execute()

    return {
      answers: brief.answers,
      budgetCurrency: brief.budget_currency,
      clientName: brief.client_name,
      commissionId: brief.commission_id,
      description: brief.description,
      preferredDeadline: brief.preferred_deadline,
      serviceTitle: commission.service_title_snapshot,
      submittedAt: brief.submitted_at.toISOString(),
      version: brief.version,
      workspaceId: brief.workspace_id,
      attachments: attachmentRows.map(row => ({
        contentType: row.content_type,
        fileId: row.file_id,
        fileName: row.file_name,
        position: row.position,
        sizeBytes: row.size_bytes,
      })),
      budgetAmount:
        brief.budget_amount === null
          ? null
          : parseSafeNonNegativeInt(brief.budget_amount, 'brief.budget_amount'),
    }
  }

  async readClarificationReply(): Promise<ScopedClarificationReply | null> {
    let query = this.#db
      .selectFrom('clarifications as cl')
      .innerJoin('commissions as c', 'c.id', 'cl.commission_id')
      .select([
        'cl.id',
        'cl.status',
        'cl.reply_revision',
        'cl.questions',
        'cl.answers',
        'cl.answered_at',
      ])
      .where('cl.commission_id', '=', this.#scope.commissionId)
      .where('c.workspace_id', '=', this.#scope.workspaceId)

    if (this.#scope.clarificationId !== undefined) {
      query = query.where('cl.id', '=', this.#scope.clarificationId)
    }
    if (this.#scope.replyRevision !== undefined) {
      query = query.where('cl.reply_revision', '=', this.#scope.replyRevision)
    }

    const row = await query.executeTakeFirst()
    if (!row) return null

    return {
      answeredAt: row.answered_at ? row.answered_at.toISOString() : null,
      answers: row.answers,
      clarificationId: row.id,
      questions: row.questions,
      replyRevision: row.reply_revision,
      status: row.status,
    }
  }

  async readServicePolicy(): Promise<ScopedServicePolicy | null> {
    const row = await this.#db
      .selectFrom('commissions as c')
      .innerJoin('services as s', join =>
        join.onRef('s.id', '=', 'c.service_id').onRef('s.workspace_id', '=', 'c.workspace_id'),
      )
      .innerJoin('workspaces as w', 'w.id', 'c.workspace_id')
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
      .where('c.id', '=', this.#scope.commissionId)
      .where('c.workspace_id', '=', this.#scope.workspaceId)
      .executeTakeFirst()

    if (!row) return null

    if (row.policy_source === 'serviceSpecific') {
      return {
        defaultMilestoneLabels: row.default_milestone_labels,
        includedRevisions: row.policy_included_revisions ?? 0,
        policySource: 'serviceSpecific',
        terms: row.policy_terms ?? '',
        extraRevisionPrice:
          row.policy_extra_revision_price === null
            ? null
            : parseSafeNonNegativeInt(
                row.policy_extra_revision_price,
                'policy_extra_revision_price',
              ),
      }
    }

    return {
      defaultMilestoneLabels: row.default_milestone_labels,
      includedRevisions: row.default_policy_included_revisions,
      policySource: 'workspaceDefault',
      terms: row.default_policy_terms,
      extraRevisionPrice:
        row.default_policy_extra_revision_price === null
          ? null
          : parseSafeNonNegativeInt(
              row.default_policy_extra_revision_price,
              'default_policy_extra_revision_price',
            ),
    }
  }

  async readStructuredPricing(): Promise<ScopedStructuredPricing | null> {
    const row = await this.#db
      .selectFrom('commissions as c')
      .innerJoin('services as s', join =>
        join.onRef('s.id', '=', 'c.service_id').onRef('s.workspace_id', '=', 'c.workspace_id'),
      )
      .innerJoin('workspaces as w', 'w.id', 'c.workspace_id')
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
      .where('c.id', '=', this.#scope.commissionId)
      .where('c.workspace_id', '=', this.#scope.workspaceId)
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
    const row = await this.#db
      .selectFrom('commissions as c')
      .innerJoin('workspaces as w', 'w.id', 'c.workspace_id')
      .select(['w.time_zone', 'w.working_hours', 'w.calendar_exceptions', 'w.capacity_soft_limit'])
      .where('c.id', '=', this.#scope.commissionId)
      .where('c.workspace_id', '=', this.#scope.workspaceId)
      .executeTakeFirst()

    if (!row) return null

    return {
      calendarExceptions: row.calendar_exceptions,
      capacitySoftLimit: row.capacity_soft_limit,
      timeZone: row.time_zone,
      workingHours: row.working_hours,
    }
  }

  async readWorkload(asOf: Date = new Date()): Promise<ActiveCommitment[]> {
    const commission = await this.#verifyCommissionRow()
    if (!commission) return []

    const [projectRows, holdRows] = await Promise.all([
      this.#db
        .selectFrom('projects')
        .select(['commission_id', 'start_date', 'delivery_date'])
        .where('workspace_id', '=', this.#scope.workspaceId)
        .where('commission_id', '!=', this.#scope.commissionId)
        .where('status', '!=', 'Completed')
        .where('start_date', 'is not', null)
        .where('delivery_date', 'is not', null)
        .execute(),
      this.#db
        .selectFrom('holds')
        .select(['commission_id', 'start_date', 'delivery_date'])
        .where('workspace_id', '=', this.#scope.workspaceId)
        .where('commission_id', '!=', this.#scope.commissionId)
        .where('status', '=', 'Active')
        .where('expires_at', '>', asOf)
        .execute(),
    ])

    const commitments: ActiveCommitment[] = []
    for (const p of projectRows) {
      if (p.start_date !== null && p.delivery_date !== null) {
        commitments.push({
          commissionId: p.commission_id,
          endDate: p.delivery_date,
          kind: 'Project',
          startDate: p.start_date,
        })
      }
    }
    for (const h of holdRows) {
      commitments.push({
        commissionId: h.commission_id,
        endDate: h.delivery_date,
        kind: 'Hold',
        startDate: h.start_date,
      })
    }
    return commitments
  }
}
