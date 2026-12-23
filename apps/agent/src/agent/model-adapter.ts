import type {
  AnalysisResult,
  Quote,
  Schedule,
  UnknownItem,
  UsageRightsKind,
  WarningItem,
} from '../contracts/messages.ts'
import type {
  CommissionScope,
  ScopedBrief,
  ScopedServicePolicy,
  ScopedStructuredPricing,
} from '../db/scoped-repository.ts'
import type { CommissionTools } from '../tools/commission-tools.ts'

import { compareLocalDates } from '../calculators/working-hours.ts'

export interface AnalyzeCommissionContext {
  scope: CommissionScope
  tools: CommissionTools
  referenceTime: Date
}

export interface CommissionModelAdapter {
  analyze: (ctx: AnalyzeCommissionContext) => Promise<AnalysisResult>
}

export interface StubModelOverrides {
  usageRights?: UsageRightsKind
  selectedAddOnIds?: string[]
  unknowns?: UnknownItem[]
  exclusions?: string[]
}

export interface StubModelAdapterOptions {
  overridesByCommissionId?: Record<string, StubModelOverrides>
}

function inferUsageRights(brief: ScopedBrief): UsageRightsKind {
  for (const answer of brief.answers) {
    const normalized = answer.value.toLowerCase()
    if (normalized.includes('komersial') || normalized.includes('commercial')) {
      return 'Commercial'
    }
    if (normalized.includes('pribadi') || normalized.includes('personal')) {
      return 'Personal'
    }
  }

  const description = brief.description.toLowerCase()
  if (description.includes('belum pasti') || description.includes('belum jelas')) {
    return 'Unknown'
  }
  if (
    description.includes('komersial') ||
    description.includes('commercial') ||
    description.includes('brand') ||
    description.includes('promosi') ||
    description.includes('iklan')
  ) {
    return 'Commercial'
  }
  if (description.includes('pribadi') || description.includes('personal')) {
    return 'Personal'
  }
  return 'Unknown'
}

function buildWarnings(
  brief: ScopedBrief,
  quote: Quote,
  schedule: Schedule,
  unknowns: UnknownItem[],
): WarningItem[] {
  const warnings: WarningItem[] = []
  if (schedule.capacity.exceedsSoftLimit) {
    warnings.push({
      code: 'CapacityExceeded',
      message: `${schedule.capacity.overlappingCommitments.length} komitmen aktif bertabrakan dengan jadwal yang diminta. Batas bersamaan adalah ${String(schedule.capacity.softLimit)}.`,
    })
  }
  if (
    schedule.preferredDeadline !== undefined &&
    compareLocalDates(schedule.preferredDeadline, schedule.projectedDeliveryDate) < 0
  ) {
    warnings.push({
      code: 'RushDeadline',
      message: `Target ${schedule.preferredDeadline} lebih awal dari proyeksi normal ${schedule.projectedDeliveryDate}. Biaya percepatan mengikuti aturan harga layanan.`,
    })
  }
  if (
    brief.budgetAmount !== null &&
    brief.budgetCurrency === quote.currency &&
    quote.totalAmount !== null &&
    quote.totalAmount > brief.budgetAmount
  ) {
    warnings.push({
      code: 'BudgetExceeded',
      message: `Total rekomendasi ${quote.totalAmount} ${quote.currency} melebihi anggaran klien ${brief.budgetAmount} ${brief.budgetCurrency}.`,
    })
  }
  if (unknowns.length > 0) {
    warnings.push({
      code: 'BriefGap',
      message: `Terdapat ${unknowns.length} hal pada Brief yang masih perlu dipastikan sebelum Proposal dikirim.`,
    })
  }
  return warnings
}

/**
 * Deterministic stubbed Claude adapter for independent local development and tests. Executes the
 * real scoped Mastra tools without calling Anthropic.
 */
export function createStubCommissionModelAdapter(
  options: StubModelAdapterOptions = {},
): CommissionModelAdapter {
  return {
    async analyze({ scope, tools }) {
      const toolContext = {} as never
      const [brief, policy, pricing] = await Promise.all([
        tools.ReadBrief.execute!({}, toolContext) as Promise<ScopedBrief | null>,
        tools.ReadServicePolicy.execute!({}, toolContext) as Promise<ScopedServicePolicy | null>,
        tools.ReadStructuredPricing.execute!(
          {},
          toolContext,
        ) as Promise<ScopedStructuredPricing | null>,
      ])

      if (!brief) {
        throw new Error(`Brief not found for scoped Commission ${scope.commissionId}`)
      }
      if (!policy) {
        throw new Error(`Service Policy not found for scoped Commission ${scope.commissionId}`)
      }
      if (!pricing) {
        throw new Error(`Structured pricing not found for scoped Commission ${scope.commissionId}`)
      }

      const override = options.overridesByCommissionId?.[scope.commissionId]
      const usageRights = override?.usageRights ?? inferUsageRights(brief)
      const selectedAddOnIds = override?.selectedAddOnIds ?? []
      const preferredDeadline = brief.preferredDeadline ?? undefined

      const [quote, schedule] = await Promise.all([
        tools.CalculateQuote.execute!(
          {
            preferredDeadline,
            selectedAddOnIds,
            usageRights,
          },
          toolContext,
        ) as Promise<Quote>,
        tools.CheckCapacity.execute!(
          {
            preferredDeadline,
          },
          toolContext,
        ) as Promise<Schedule>,
      ])

      const unknowns: UnknownItem[] = override?.unknowns ? [...override.unknowns] : []
      if (usageRights === 'Unknown' && !unknowns.some(u => u.topic === 'UsageRights')) {
        unknowns.push({
          description: 'Cakupan hak penggunaan (pribadi atau komersial) belum dikonfirmasi.',
          topic: 'UsageRights',
        })
      }

      const warnings = buildWarnings(brief, quote, schedule, unknowns)
      const revisions: AnalysisResult['recommendation']['revisions'] = {
        includedRevisions: policy.includedRevisions,
      }
      if (policy.extraRevisionPrice !== null) {
        revisions.extraRevisionPrice = policy.extraRevisionPrice
      }

      return {
        quote,
        schedule,
        unknowns,
        warnings,
        recommendation: {
          revisions,
          summary: `Rekomendasi draf untuk ${brief.serviceTitle} berdasarkan Brief klien dan aturan layanan terstruktur.`,
          milestoneLabels:
            policy.defaultMilestoneLabels.length > 0
              ? policy.defaultMilestoneLabels
              : ['Sketsa', 'Finalisasi'],
          scope: {
            deliverables: [`Hasil utama sesuai layanan ${brief.serviceTitle}`],
            description: brief.description,
            exclusions: override?.exclusions ?? ['Berkas sumber berlapis'],
          },
          usageRights: {
            kind: usageRights,
            terms:
              usageRights === 'Personal'
                ? 'Untuk penggunaan pribadi, tanpa penggunaan komersial.'
                : usageRights === 'Commercial'
                  ? 'Hak pakai komersial sesuai ruang lingkup yang disetujui.'
                  : 'Hak penggunaan perlu dipastikan sebelum Proposal dikirim.',
          },
          ...(policy.terms ? { servicePolicyTerms: policy.terms } : {}),
        },
      }
    },
  }
}
