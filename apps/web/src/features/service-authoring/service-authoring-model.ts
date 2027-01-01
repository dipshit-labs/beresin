import type {
  AuthorizedAddOnGroup,
  AuthorizedAddOnOption,
  AuthorizedServiceAuthoringRecord,
  CreateWorkspaceServiceRequest,
  LexicalTermsDocument,
  LinkedFormChoiceRef,
  Money,
  MultipleChoiceRequestFormField,
  PolicyFieldSource,
  PublicAddOnGroup,
  PublicAddOnOption,
  PublicEffectivePolicy,
  PublicRequestFormConfiguration,
  PublicServicePricingBasis,
  ResolvedLexicalTermsDocument,
  ServicePolicyConfiguration,
  ServiceRequestFormAuthoringConfig,
  SingleChoiceRequestFormField,
  UpdateWorkspaceServiceRequest,
  WorkspaceDefaultPolicy,
  WorkspaceDefaultPolicyPatch,
} from '@/lib/api/service-authoring-v2'

import { isSupportedIsoCurrency } from './iso-4217'
import {
  createBlockUuid,
  createStarterLexicalDocument,
  exceedsCodePointLimit,
  resolveLexicalTermsPreview,
  stripPrivateTermsMetadata,
} from './lexical-terms'

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER)
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export interface ServiceAuthoringDraft {
  readonly addOnGroups: readonly AuthorizedAddOnGroup[]
  readonly baseEstimatedTurnaroundWorkingDays: number
  readonly basePrice: Money
  readonly name: string
  readonly policyConfiguration: ServicePolicyConfiguration
  readonly requestFormConfig: ServiceRequestFormAuthoringConfig
  readonly serviceAgentGuidance: string | null
  readonly serviceIntakeOpen: boolean
  readonly slug: string
  readonly summary: string
}

export interface ValidationIssue {
  readonly code: string
  readonly fieldId: string
  readonly message: string
  readonly pointer: string
}

export interface ProvisionalEstimateLine {
  readonly additionalWorkingDays: number
  readonly addOnId: string
  readonly groupId: string
  readonly label: string
  readonly lineAmount: number
  readonly quantity: number
  readonly resolvedUnitAmount: number
}

export interface ProvisionalEstimateResult {
  readonly additionalWorkingDays: number
  readonly addOnsSubtotal: number
  readonly commitment: 'non_binding_estimate'
  readonly currency: string
  readonly issues: readonly string[]
  readonly lines: readonly ProvisionalEstimateLine[]
  readonly totalAmount: number
  readonly totalWorkingDays: number
  readonly valid: boolean
}

export interface PublicServicePreviewProjection {
  readonly effectivePolicy: PublicEffectivePolicy
  readonly name: string
  readonly pricingBasis: PublicServicePricingBasis
  readonly publicDesignerName: string
  readonly requestForm: PublicRequestFormConfiguration
  readonly serviceIntakeOpen: boolean
  readonly serviceRevision: number
  readonly serviceSlug: string
  readonly summary: string
  readonly termsError: string | null
  readonly workspaceIntakeOpen: boolean
}

export interface EffectivePolicySnapshot {
  readonly fieldSources: {
    readonly includedRevisionCount: PolicyFieldSource
    readonly offeredUsageRights: PolicyFieldSource
    readonly privatePolicyGuidance: PolicyFieldSource
    readonly termsDocument: PolicyFieldSource
  }
  readonly includedRevisionCount: number
  readonly offeredUsageRights: string
  readonly privatePolicyGuidance: string | null
  readonly resolvedTerms: ResolvedLexicalTermsDocument | null
  readonly termsDocument: LexicalTermsDocument
  readonly termsError: string | null
}

export function slugifyServiceName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
}

export function draftFromAuthorizedService(
  record: AuthorizedServiceAuthoringRecord,
): ServiceAuthoringDraft {
  return {
    name: record.name,
    addOnGroups: structuredClone(record.pricingBasis.addOnGroups),
    baseEstimatedTurnaroundWorkingDays: record.pricingBasis.baseEstimatedTurnaroundWorkingDays,
    basePrice: { ...record.pricingBasis.basePrice },
    policyConfiguration: structuredClone(record.policyConfiguration),
    serviceAgentGuidance: record.serviceAgentGuidance,
    serviceIntakeOpen: record.serviceIntakeOpen,
    slug: record.slug,
    summary: record.summary,
    requestFormConfig: {
      fields: structuredClone(record.requestForm.fields),
      schemaVersion: 2,
    },
  }
}

export function createEmptyServiceDraft(workspaceCurrency: string): ServiceAuthoringDraft {
  return {
    name: '',
    addOnGroups: [],
    baseEstimatedTurnaroundWorkingDays: 5,
    basePrice: { amount: 0, currency: workspaceCurrency },
    requestFormConfig: { fields: [], schemaVersion: 2 },
    serviceAgentGuidance: null,
    serviceIntakeOpen: false,
    slug: '',
    summary: '',
    policyConfiguration: {
      includedRevisionCount: { mode: 'inherit' },
      offeredUsageRights: { mode: 'inherit' },
      privatePolicyGuidance: { mode: 'inherit' },
      termsDocument: { mode: 'inherit' },
    },
  }
}

export function createStarterServiceDraft(workspaceCurrency: string): ServiceAuthoringDraft {
  return {
    name: 'Poster Konser A3, 300 DPI',
    baseEstimatedTurnaroundWorkingDays: 5,
    basePrice: { amount: 500_000, currency: workspaceCurrency },
    requestFormConfig: { fields: [], schemaVersion: 2 },
    serviceIntakeOpen: false,
    slug: 'poster-konser-a3-300-dpi',
    summary: 'Ilustrasi utama dan tata letak tipografi poster konser siap cetak A3 300 DPI.',
    addOnGroups: [
      {
        groupId: createBlockUuid(),
        label: 'Format & ukuran cetak',
        required: true,
        selectionMode: 'single',
        options: [
          {
            additionalTurnaround: { enabled: false },
            addOnId: createBlockUuid(),
            defaultQuantity: 1,
            description: 'File siap cetak A3 300 DPI CMYK.',
            label: 'Poster A3 standar (300 DPI)',
            maxQuantity: 1,
            visibility: 'client_selectable',
            unitRule: {
              kind: 'fixed',
              unitAmount: { amount: 0, currency: workspaceCurrency },
            },
          },
          {
            additionalTurnaround: { enabled: true, workingDaysPerUnit: 2 },
            addOnId: createBlockUuid(),
            defaultQuantity: 1,
            description: 'Tambahan adaptasi format banner cetak & feed sosial.',
            label: 'Paket A3 + adaptasi banner cetak',
            maxQuantity: 1,
            unitRule: { basisPoints: 2000, kind: 'percentage' },
            visibility: 'client_selectable',
          },
        ],
      },
      {
        groupId: createBlockUuid(),
        label: 'Tambahan produksi',
        required: false,
        selectionMode: 'multiple',
        options: [
          {
            additionalTurnaround: { enabled: true, workingDaysPerUnit: 2 },
            addOnId: createBlockUuid(),
            defaultQuantity: 1,
            description: 'Variasi ilustrasi pendukung per lembar.',
            label: 'Variasi ilustrasi karakter tambahan',
            maxQuantity: 3,
            unitRule: { basisPoints: 1500, kind: 'percentage' },
            visibility: 'client_selectable',
          },
          {
            additionalTurnaround: { enabled: false },
            addOnId: createBlockUuid(),
            defaultQuantity: 1,
            description: 'File layer PSD/AI terorganisasi.',
            label: 'File sumber layer terbuka (PSD/AI)',
            maxQuantity: 1,
            visibility: 'client_selectable',
            unitRule: {
              kind: 'fixed',
              unitAmount: { amount: 150_000, currency: workspaceCurrency },
            },
          },
        ],
      },
      {
        groupId: createBlockUuid(),
        label: 'Opsi khusus Quote',
        required: false,
        selectionMode: 'multiple',
        options: [
          {
            additionalTurnaround: { enabled: false },
            addOnId: createBlockUuid(),
            defaultQuantity: 1,
            description: 'Penyesuaian prioritas evaluasi jadwal pada Quote.',
            label: 'Koordinasi pracetak dengan percetakan klien',
            maxQuantity: 1,
            visibility: 'quote_only',
            agentGuidance:
              'Tawarkan hanya bila kalender workspace memiliki slot kosong dan klien meminta jadwal dipercepat.',
            unitRule: {
              kind: 'fixed',
              unitAmount: { amount: 100_000, currency: workspaceCurrency },
            },
          },
        ],
      },
    ],
    policyConfiguration: {
      includedRevisionCount: { mode: 'inherit' },
      privatePolicyGuidance: { mode: 'inherit' },
      termsDocument: { mode: 'override', value: createStarterLexicalDocument() },
      offeredUsageRights: {
        mode: 'override',
        value:
          'Publikasi digital dan cetak poster hingga 500 lembar untuk 1 acara musik yang disepakati.',
      },
    },
    serviceAgentGuidance:
      'Pastikan ukuran cetak final dan batas waktu naik cetak tercantum sebelum menyusun Quote.',
  }
}

export function resolveUnitAmountBigInt(
  basePriceAmount: number,
  option: Pick<AuthorizedAddOnOption, 'unitRule'>,
):
  | { readonly ok: false; readonly reason: string }
  | { readonly ok: true; readonly unitAmount: number } {
  if (!Number.isSafeInteger(basePriceAmount) || basePriceAmount < 0) {
    return { ok: false, reason: 'Harga dasar tidak valid.' }
  }

  if (option.unitRule.kind === 'fixed') {
    const amt = option.unitRule.unitAmount.amount
    if (!Number.isSafeInteger(amt) || amt < 0) {
      return { ok: false, reason: 'Nominal add-on melebihi batas aman.' }
    }
    return { ok: true, unitAmount: amt }
  }

  const bps = option.unitRule.basisPoints
  if (!Number.isSafeInteger(bps) || bps < 0) {
    return { ok: false, reason: 'Nilai basis points tidak valid.' }
  }

  const product = BigInt(basePriceAmount) * BigInt(bps)
  const numerator = product + 5000n
  if (product > MAX_SAFE_BIGINT || numerator > MAX_SAFE_BIGINT) {
    return { ok: false, reason: 'Perhitungan persentase melebihi batas aman integer.' }
  }
  const unit = numerator / 10_000n
  if (unit > MAX_SAFE_BIGINT) {
    return { ok: false, reason: 'Harga per unit melebihi batas aman integer.' }
  }
  return { ok: true, unitAmount: Number(unit) }
}

interface EstimateAccumulator {
  addOnsSubtotalBig: bigint
  extraDaysBig: bigint
  readonly issues: string[]
  readonly lines: ProvisionalEstimateLine[]
}

function evaluateSelectedPublicOption(
  basePriceAmount: number,
  groupId: string,
  option: PublicAddOnOption,
  quantity: number,
  acc: EstimateAccumulator,
): void {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    acc.issues.push(`Jumlah untuk "${option.label}" minimal 1.`)
    return
  }
  if (quantity > option.maxQuantity) {
    acc.issues.push(`Jumlah "${option.label}" melebihi batas maksimal ${option.maxQuantity}.`)
    return
  }

  const unitRes = resolveUnitAmountBigInt(basePriceAmount, option)
  if (!unitRes.ok) {
    acc.issues.push(`${option.label}, ${unitRes.reason}`)
    return
  }

  const lineAmountBig = BigInt(unitRes.unitAmount) * BigInt(quantity)
  if (lineAmountBig > MAX_SAFE_BIGINT || acc.addOnsSubtotalBig + lineAmountBig > MAX_SAFE_BIGINT) {
    acc.issues.push(`Total baris "${option.label}" melebihi batas aman.`)
    return
  }
  acc.addOnsSubtotalBig += lineAmountBig

  let lineDaysBig = 0n
  if (option.additionalTurnaround.enabled) {
    if (
      !Number.isSafeInteger(option.additionalTurnaround.workingDaysPerUnit) ||
      option.additionalTurnaround.workingDaysPerUnit < 1
    ) {
      acc.issues.push(`Tambahan hari kerja "${option.label}" tidak valid.`)
      return
    }
    lineDaysBig = BigInt(option.additionalTurnaround.workingDaysPerUnit) * BigInt(quantity)
    if (lineDaysBig > MAX_SAFE_BIGINT || acc.extraDaysBig + lineDaysBig > MAX_SAFE_BIGINT) {
      acc.issues.push(`Tambahan hari kerja "${option.label}" melebihi batas aman.`)
      return
    }
    acc.extraDaysBig += lineDaysBig
  }

  acc.lines.push({
    additionalWorkingDays: Number(lineDaysBig),
    addOnId: option.addOnId,
    groupId,
    label: option.label,
    lineAmount: Number(lineAmountBig),
    quantity,
    resolvedUnitAmount: unitRes.unitAmount,
  })
}

function evaluatePublicGroupSelections(
  basePriceAmount: number,
  group: PublicAddOnGroup,
  selections: Readonly<Record<string, number>>,
  acc: EstimateAccumulator,
): void {
  const selected = group.options
    .map(option => ({ option, quantity: selections[option.addOnId] ?? 0 }))
    .filter(entry => entry.quantity > 0)

  if (group.required && selected.length === 0) {
    acc.issues.push(`Pilih minimal 1 opsi pada grup wajib "${group.label}".`)
  }
  if (group.selectionMode === 'single' && selected.length > 1) {
    acc.issues.push(`Grup "${group.label}" hanya memperbolehkan 1 pilihan.`)
  }

  for (const { option, quantity } of selected) {
    evaluateSelectedPublicOption(basePriceAmount, group.groupId, option, quantity, acc)
  }
}

export function computeProvisionalEstimate(
  pricingBasis: PublicServicePricingBasis,
  selections: Readonly<Record<string, number>>,
): ProvisionalEstimateResult {
  const acc: EstimateAccumulator = {
    addOnsSubtotalBig: 0n,
    extraDaysBig: 0n,
    issues: [],
    lines: [],
  }

  const basePriceValid =
    Number.isSafeInteger(pricingBasis.basePrice.amount) && pricingBasis.basePrice.amount >= 0
  const baseTurnaroundValid =
    Number.isSafeInteger(pricingBasis.baseEstimatedTurnaroundWorkingDays) &&
    pricingBasis.baseEstimatedTurnaroundWorkingDays >= 1

  if (!basePriceValid) {
    acc.issues.push('Harga dasar perlu diisi dengan angka yang valid.')
  }
  if (!baseTurnaroundValid) {
    acc.issues.push('Estimasi pengerjaan awal minimal 1 hari kerja.')
  }

  if (!basePriceValid || !baseTurnaroundValid) {
    return {
      additionalWorkingDays: 0,
      addOnsSubtotal: 0,
      commitment: 'non_binding_estimate',
      currency: pricingBasis.basePrice.currency,
      issues: acc.issues,
      lines: acc.lines,
      totalAmount: 0,
      totalWorkingDays: 0,
      valid: false,
    }
  }

  for (const group of pricingBasis.addOnGroups) {
    evaluatePublicGroupSelections(pricingBasis.basePrice.amount, group, selections, acc)
  }

  const totalAmountBig = BigInt(pricingBasis.basePrice.amount) + acc.addOnsSubtotalBig
  const totalDaysBig = BigInt(pricingBasis.baseEstimatedTurnaroundWorkingDays) + acc.extraDaysBig

  if (totalAmountBig > MAX_SAFE_BIGINT || totalDaysBig > MAX_SAFE_BIGINT) {
    acc.issues.push('Total estimasi melebihi batas aman perhitungan.')
  }

  return {
    additionalWorkingDays: Number(acc.extraDaysBig > MAX_SAFE_BIGINT ? 0n : acc.extraDaysBig),
    addOnsSubtotal: Number(acc.addOnsSubtotalBig > MAX_SAFE_BIGINT ? 0n : acc.addOnsSubtotalBig),
    commitment: 'non_binding_estimate',
    currency: pricingBasis.basePrice.currency,
    issues: acc.issues,
    lines: acc.lines,
    totalAmount: Number(totalAmountBig > MAX_SAFE_BIGINT ? 0n : totalAmountBig),
    totalWorkingDays: Number(totalDaysBig > MAX_SAFE_BIGINT ? 0n : totalDaysBig),
    valid: acc.issues.length === 0,
  }
}

export function resolveEffectivePolicyDraft(
  draft: ServiceAuthoringDraft,
  workspaceDefault: WorkspaceDefaultPolicy,
  serviceId: string,
  serviceRevision: number,
): EffectivePolicySnapshot {
  const { policyConfiguration } = draft
  const includedRevisionCount =
    policyConfiguration.includedRevisionCount.mode === 'override'
      ? policyConfiguration.includedRevisionCount.value
      : workspaceDefault.includedRevisionCount
  const offeredUsageRights =
    policyConfiguration.offeredUsageRights.mode === 'override'
      ? policyConfiguration.offeredUsageRights.value
      : workspaceDefault.offeredUsageRights
  const termsDocument =
    policyConfiguration.termsDocument.mode === 'override'
      ? policyConfiguration.termsDocument.value
      : workspaceDefault.termsDocument
  const privatePolicyGuidance =
    policyConfiguration.privatePolicyGuidance.mode === 'override'
      ? policyConfiguration.privatePolicyGuidance.value
      : workspaceDefault.privatePolicyGuidance

  const resolved = resolveLexicalTermsPreview(termsDocument, {
    serviceRevision,
    sourcePolicyRef: { id: serviceId, kind: 'ServicePolicy', revision: serviceRevision },
    source: {
      baseEstimatedTurnaroundWorkingDays: Math.max(1, draft.baseEstimatedTurnaroundWorkingDays),
      basePrice: draft.basePrice,
      includedRevisionCount,
      publicDesignerName: workspaceDefault.publicDesignerName,
      serviceName: draft.name.trim() || 'Draf layanan',
    },
  })

  return {
    includedRevisionCount,
    offeredUsageRights,
    privatePolicyGuidance,
    resolvedTerms: resolved.ok ? resolved.value : null,
    termsDocument,
    termsError: resolved.ok ? null : resolved.error.message,
    fieldSources: {
      includedRevisionCount:
        policyConfiguration.includedRevisionCount.mode === 'override'
          ? 'service_override'
          : 'workspace_default',
      offeredUsageRights:
        policyConfiguration.offeredUsageRights.mode === 'override'
          ? 'service_override'
          : 'workspace_default',
      privatePolicyGuidance:
        policyConfiguration.privatePolicyGuidance.mode === 'override'
          ? 'service_override'
          : 'workspace_default',
      termsDocument:
        policyConfiguration.termsDocument.mode === 'override'
          ? 'service_override'
          : 'workspace_default',
    },
  }
}

function projectPublicOption(opt: AuthorizedAddOnOption): PublicAddOnOption {
  return {
    addOnId: opt.addOnId,
    defaultQuantity: 1,
    label: opt.label,
    maxQuantity: opt.maxQuantity,
    visibility: 'client_selectable',
    additionalTurnaround: opt.additionalTurnaround.enabled
      ? { enabled: true, workingDaysPerUnit: opt.additionalTurnaround.workingDaysPerUnit }
      : { enabled: false },
    ...(opt.description ? { description: opt.description } : {}),
    ...(opt.linkedFormChoice ? { linkedFormChoice: { ...opt.linkedFormChoice } } : {}),
    unitRule:
      opt.unitRule.kind === 'fixed'
        ? { kind: 'fixed', unitAmount: { ...opt.unitRule.unitAmount } }
        : { basisPoints: opt.unitRule.basisPoints, kind: 'percentage' },
  }
}

function projectPublicAddOnGroups(
  addOnGroups: readonly AuthorizedAddOnGroup[],
): PublicAddOnGroup[] {
  const result: PublicAddOnGroup[] = []
  for (const group of addOnGroups) {
    const publicOptions = group.options
      .filter(opt => opt.visibility === 'client_selectable')
      .map(projectPublicOption)
    if (publicOptions.length > 0) {
      result.push({
        groupId: group.groupId,
        label: group.label,
        options: publicOptions,
        required: group.required,
        selectionMode: group.selectionMode,
      })
    }
  }
  return result
}

export function projectPublicServicePreview(
  draft: ServiceAuthoringDraft,
  workspaceDefault: WorkspaceDefaultPolicy,
  options: {
    readonly serviceId: string
    readonly serviceRevision: number
    readonly workspaceIntakeOpen: boolean
  },
): PublicServicePreviewProjection {
  const effective = resolveEffectivePolicyDraft(
    draft,
    workspaceDefault,
    options.serviceId,
    options.serviceRevision,
  )

  const publicResolvedTerms = effective.resolvedTerms
    ? stripPrivateTermsMetadata(effective.resolvedTerms)
    : {
        editor: 'lexical' as const,
        renderedPlainText: '',
        schemaVersion: 1 as const,
        serviceRevision: options.serviceRevision,
        resolvedFieldValues: {
          basePrice: '',
          estimatedTurnaroundWorkingDays: '',
          includedRevisionCount: String(effective.includedRevisionCount),
          publicDesignerName: workspaceDefault.publicDesignerName,
          serviceName: draft.name.trim() || 'Draf layanan',
        },
        root: {
          type: 'root' as const,
          children: [],
          direction: 'ltr' as const,
          format: '' as const,
          indent: 0 as const,
          version: 1 as const,
        },
      }

  return {
    name: draft.name.trim() || 'Nama layanan belum diisi',
    publicDesignerName: workspaceDefault.publicDesignerName,
    serviceIntakeOpen: draft.serviceIntakeOpen,
    serviceRevision: options.serviceRevision,
    serviceSlug: draft.slug,
    summary: draft.summary.trim() || 'Ringkasan layanan belum diisi.',
    termsError: effective.termsError,
    workspaceIntakeOpen: options.workspaceIntakeOpen,
    effectivePolicy: {
      includedRevisionCount: effective.includedRevisionCount,
      offeredUsageRights: effective.offeredUsageRights,
      resolvedTerms: publicResolvedTerms,
    },
    pricingBasis: {
      addOnGroups: projectPublicAddOnGroups(draft.addOnGroups),
      baseEstimatedTurnaroundWorkingDays: draft.baseEstimatedTurnaroundWorkingDays,
      basePrice: { ...draft.basePrice },
      serviceId: options.serviceId,
      serviceRevision: options.serviceRevision,
    },
    requestForm: {
      fields: structuredClone(draft.requestFormConfig.fields),
      schemaVersion: 2,
      serviceId: options.serviceId,
      serviceRevision: options.serviceRevision,
    },
  }
}

export function getDefaultPublicPreviewSelections(
  pricingBasis: PublicServicePricingBasis,
): Record<string, number> {
  const selections: Record<string, number> = {}
  for (const group of pricingBasis.addOnGroups) {
    if (group.required && group.options[0]) {
      selections[group.options[0].addOnId] = 1
    }
  }
  return selections
}

function collectAddOnLinkMaps(
  addOnGroups: readonly AuthorizedAddOnGroup[],
  issues: ValidationIssue[],
): {
  readonly allAddOns: Map<string, AuthorizedAddOnOption>
  readonly selectableAddOns: Map<string, AuthorizedAddOnOption>
} {
  const allAddOns = new Map<string, AuthorizedAddOnOption>()
  const selectableAddOns = new Map<string, AuthorizedAddOnOption>()
  const seenChoices = new Set<string>()

  addOnGroups.forEach((group, gIdx) => {
    group.options.forEach((opt, oIdx) => {
      allAddOns.set(opt.addOnId, opt)
      if (opt.visibility === 'client_selectable') selectableAddOns.set(opt.addOnId, opt)
      if (!opt.linkedFormChoice) return
      if (opt.visibility === 'quote_only') {
        issues.push({
          code: 'invalid_linked_form_choice',
          fieldId: `opt-vis-${opt.addOnId}`,
          message: `Opsi "${opt.label || 'tanpa nama'}" terhubung ke form brief sehingga tidak boleh diubah menjadi khusus Quote.`,
          pointer: `/addOnGroups/${gIdx}/options/${oIdx}/linkedFormChoice`,
        })
      }
      const key = `${opt.linkedFormChoice.fieldId}:${opt.linkedFormChoice.optionId}`
      if (seenChoices.has(key)) {
        issues.push({
          code: 'invalid_linked_form_choice',
          fieldId: `opt-label-${opt.addOnId}`,
          message: 'Pilihan form brief sudah ditautkan ke add-on lain.',
          pointer: `/addOnGroups/${gIdx}/options/${oIdx}/linkedFormChoice`,
        })
      }
      seenChoices.add(key)
    })
  })

  return { allAddOns, selectableAddOns }
}

function validateChoiceFieldOptions(
  field: SingleChoiceRequestFormField | MultipleChoiceRequestFormField,
  fIdx: number,
  selectableAddOns: ReadonlyMap<string, AuthorizedAddOnOption>,
  formLinkedAddOns: Map<string, LinkedFormChoiceRef>,
  issues: ValidationIssue[],
): void {
  const seenOptIds = new Set<string>()
  field.options.forEach((choiceOpt, oIdx) => {
    if (seenOptIds.has(choiceOpt.optionId)) {
      issues.push({
        code: 'invalid_linked_form_choice',
        fieldId: 'sec-addons',
        message: 'Terdapat pilihan form brief yang duplikat pada layanan ini.',
        pointer: `/requestFormConfig/fields/${fIdx}/options/${oIdx}/optionId`,
      })
    }
    seenOptIds.add(choiceOpt.optionId)

    if (!choiceOpt.linkedAddOnId) return
    if (formLinkedAddOns.has(choiceOpt.linkedAddOnId)) {
      issues.push({
        code: 'invalid_linked_form_choice',
        fieldId: `opt-label-${choiceOpt.linkedAddOnId}`,
        message: 'Satu add-on hanya boleh ditautkan ke satu pilihan form brief.',
        pointer: `/requestFormConfig/fields/${fIdx}/options/${oIdx}/linkedAddOnId`,
      })
    }
    formLinkedAddOns.set(choiceOpt.linkedAddOnId, {
      fieldId: field.fieldId,
      optionId: choiceOpt.optionId,
    })

    const matched = selectableAddOns.get(choiceOpt.linkedAddOnId)
    const linkMatches =
      matched?.linkedFormChoice?.fieldId === field.fieldId &&
      matched.linkedFormChoice.optionId === choiceOpt.optionId
    if (!linkMatches) {
      issues.push({
        code: 'invalid_linked_form_choice',
        fieldId: `opt-label-${choiceOpt.linkedAddOnId}`,
        message: `Tautan form brief untuk pilihan "${choiceOpt.label}" harus tetap terhubung ke add-on yang bisa dipilih klien.`,
        pointer: `/requestFormConfig/fields/${fIdx}/options/${oIdx}/linkedAddOnId`,
      })
    }
  })
}

function validateMultipleChoiceBounds(
  field: MultipleChoiceRequestFormField,
  fIdx: number,
  issues: ValidationIssue[],
): void {
  if (!field.constraints) return
  const { maxSelections, minSelections } = field.constraints
  if (minSelections !== undefined && minSelections > field.options.length) {
    issues.push({
      code: 'invalid_linked_form_choice',
      fieldId: 'sec-addons',
      message: 'Minimum pilihan form brief melebihi jumlah opsi tersedia.',
      pointer: `/requestFormConfig/fields/${fIdx}/constraints/minSelections`,
    })
  }
  if (maxSelections !== undefined && maxSelections > field.options.length) {
    issues.push({
      code: 'invalid_linked_form_choice',
      fieldId: 'sec-addons',
      message: 'Maksimum pilihan form brief melebihi jumlah opsi tersedia.',
      pointer: `/requestFormConfig/fields/${fIdx}/constraints/maxSelections`,
    })
  }
  if (minSelections !== undefined && maxSelections !== undefined && minSelections > maxSelections) {
    issues.push({
      code: 'invalid_linked_form_choice',
      fieldId: 'sec-addons',
      message: 'Minimum pilihan form brief melebihi batas maksimum.',
      pointer: `/requestFormConfig/fields/${fIdx}/constraints/minSelections`,
    })
  }
}

function validateRequestFormAndLinks(
  addOnGroups: readonly AuthorizedAddOnGroup[],
  requestFormConfig: ServiceRequestFormAuthoringConfig,
  issues: ValidationIssue[],
): void {
  const { allAddOns, selectableAddOns } = collectAddOnLinkMaps(addOnGroups, issues)
  const seenFieldIds = new Set<string>()
  const formLinkedAddOns = new Map<string, LinkedFormChoiceRef>()

  requestFormConfig.fields.forEach((field, fIdx) => {
    if (seenFieldIds.has(field.fieldId)) {
      issues.push({
        code: 'invalid_linked_form_choice',
        fieldId: 'sec-addons',
        message: 'Terdapat pertanyaan form brief yang duplikat pada layanan ini.',
        pointer: `/requestFormConfig/fields/${fIdx}/fieldId`,
      })
    }
    seenFieldIds.add(field.fieldId)

    if (field.answerType === 'choice') {
      validateChoiceFieldOptions(field, fIdx, selectableAddOns, formLinkedAddOns, issues)
      if (field.selectionMode === 'multiple') {
        validateMultipleChoiceBounds(field, fIdx, issues)
      }
    }
  })

  for (const [addOnId, opt] of allAddOns.entries()) {
    if (!opt.linkedFormChoice) continue
    const paired = formLinkedAddOns.get(addOnId)
    if (
      paired?.fieldId !== opt.linkedFormChoice.fieldId ||
      paired.optionId !== opt.linkedFormChoice.optionId
    ) {
      issues.push({
        code: 'invalid_linked_form_choice',
        fieldId: `opt-label-${addOnId}`,
        message: `Add-on "${opt.label || 'tanpa nama'}" merujuk pilihan form brief yang tidak ditemukan.`,
        pointer: '/addOnGroups',
      })
    }
  }
}

function validateOptionUnitRule(
  basePriceAmount: number,
  workspaceCurrency: string,
  opt: AuthorizedAddOnOption,
  ptrPrefix: string,
  issues: ValidationIssue[],
): void {
  if (opt.unitRule.kind === 'fixed') {
    if (opt.unitRule.unitAmount.currency !== workspaceCurrency) {
      issues.push({
        code: 'currency_mismatch',
        fieldId: `opt-val-${opt.addOnId}`,
        message: `Mata uang opsi "${opt.label || 'opsi'}" harus ${workspaceCurrency}.`,
        pointer: `${ptrPrefix}/unitRule/unitAmount/currency`,
      })
    }
    if (
      !Number.isSafeInteger(opt.unitRule.unitAmount.amount) ||
      opt.unitRule.unitAmount.amount < 0
    ) {
      issues.push({
        code: 'invalid_request',
        fieldId: `opt-val-${opt.addOnId}`,
        message: `Nominal opsi "${opt.label || 'opsi'}" tidak boleh negatif.`,
        pointer: `${ptrPrefix}/unitRule/unitAmount/amount`,
      })
    }
    return
  }

  if (!Number.isSafeInteger(opt.unitRule.basisPoints) || opt.unitRule.basisPoints < 0) {
    issues.push({
      code: 'invalid_request',
      fieldId: `opt-val-${opt.addOnId}`,
      message: `Persentase (bps) opsi "${opt.label || 'opsi'}" tidak valid.`,
      pointer: `${ptrPrefix}/unitRule/basisPoints`,
    })
  }
}

function validateAddOnOption(
  draft: ServiceAuthoringDraft,
  workspaceCurrency: string,
  opt: AuthorizedAddOnOption,
  gIdx: number,
  oIdx: number,
  seenAddOnIds: Set<string>,
  issues: ValidationIssue[],
): void {
  const ptrPrefix = `/addOnGroups/${gIdx}/options/${oIdx}`
  if (seenAddOnIds.has(opt.addOnId)) {
    issues.push({
      code: 'invalid_linked_form_choice',
      fieldId: `opt-label-${opt.addOnId}`,
      message: 'ID opsi add-on tidak boleh duplikat.',
      pointer: `${ptrPrefix}/addOnId`,
    })
  }
  seenAddOnIds.add(opt.addOnId)

  if (!opt.label.trim()) {
    issues.push({
      code: 'invalid_request',
      fieldId: `opt-label-${opt.addOnId}`,
      message: 'Isi nama opsi add-on.',
      pointer: `${ptrPrefix}/label`,
    })
  }
  if (!Number.isSafeInteger(opt.maxQuantity) || opt.maxQuantity < 1) {
    issues.push({
      code: 'invalid_request',
      fieldId: `opt-maxqty-${opt.addOnId}`,
      message: `Batas maksimal jumlah "${opt.label || 'opsi'}" minimal 1.`,
      pointer: `${ptrPrefix}/maxQuantity`,
    })
  }

  validateOptionUnitRule(draft.basePrice.amount, workspaceCurrency, opt, ptrPrefix, issues)

  if (
    opt.additionalTurnaround.enabled &&
    (!Number.isSafeInteger(opt.additionalTurnaround.workingDaysPerUnit) ||
      opt.additionalTurnaround.workingDaysPerUnit < 1)
  ) {
    issues.push({
      code: 'invalid_request',
      fieldId: `opt-days-${opt.addOnId}`,
      message: `Tambahan hari kerja "${opt.label || 'opsi'}" minimal 1 hari per unit saat aktif.`,
      pointer: `${ptrPrefix}/additionalTurnaround/workingDaysPerUnit`,
    })
  }
}

function resolveTermsErrorFieldId(policyConfiguration: ServicePolicyConfiguration): string {
  if (policyConfiguration.termsDocument.mode === 'inherit') return 'sec-policy'
  const firstTermsBlock = policyConfiguration.termsDocument.value.root.children[0]
  return firstTermsBlock?.type === 'list' ? 'field-terms-block-0-item-0' : 'field-terms-block-0'
}

function validatePolicyDraftFields(
  draft: ServiceAuthoringDraft,
  workspaceDefault: WorkspaceDefaultPolicy,
  issues: ValidationIssue[],
): void {
  const { policyConfiguration } = draft
  if (policyConfiguration.includedRevisionCount.mode === 'override') {
    const revCount = policyConfiguration.includedRevisionCount.value
    if (!Number.isInteger(revCount) || revCount < 0 || revCount > 999) {
      issues.push({
        code: 'invalid_policy_configuration',
        fieldId: 'field-policy-revisions',
        message: 'Jumlah revisi termasuk harus antara 0 sampai 999.',
        pointer: '/policyConfiguration/includedRevisionCount/value',
      })
    }
  }
  if (policyConfiguration.offeredUsageRights.mode === 'override') {
    const rights = policyConfiguration.offeredUsageRights.value
    if (!rights.trim() || exceedsCodePointLimit(rights, 500)) {
      issues.push({
        code: 'invalid_policy_configuration',
        fieldId: 'field-policy-usage-rights',
        message: 'Hak pakai yang ditawarkan wajib diisi (maksimal 500 karakter).',
        pointer: '/policyConfiguration/offeredUsageRights/value',
      })
    }
  }
  if (policyConfiguration.privatePolicyGuidance.mode === 'override') {
    const guidance = policyConfiguration.privatePolicyGuidance.value
    if (guidance !== null && (!guidance.trim() || exceedsCodePointLimit(guidance, 4000))) {
      issues.push({
        code: 'invalid_policy_configuration',
        fieldId: 'field-policy-private-guidance',
        message: 'Panduan privat aturan tidak boleh hanya spasi dan maksimal 4.000 karakter.',
        pointer: '/policyConfiguration/privatePolicyGuidance/value',
      })
    }
  }
  const effective = resolveEffectivePolicyDraft(draft, workspaceDefault, 'candidate', 1)
  if (!effective.resolvedTerms && effective.termsError) {
    issues.push({
      code: 'invalid_terms_document',
      fieldId: resolveTermsErrorFieldId(policyConfiguration),
      message: effective.termsError,
      pointer: '/policyConfiguration/termsDocument/value',
    })
  }
}

function validateBasicServiceFields(
  draft: ServiceAuthoringDraft,
  workspaceCurrency: string,
  issues: ValidationIssue[],
): void {
  if (!draft.name.trim() || exceedsCodePointLimit(draft.name, 120)) {
    issues.push({
      code: 'invalid_request',
      fieldId: 'field-service-name',
      message: 'Isi nama layanan agar klien tahu paket yang ditawarkan (maksimal 120 karakter).',
      pointer: '/name',
    })
  }
  const trimmedSlug = draft.slug.trim()
  if (!trimmedSlug || trimmedSlug.length > 80 || !SLUG_PATTERN.test(trimmedSlug)) {
    issues.push({
      code: 'invalid_request',
      fieldId: 'field-service-slug',
      pointer: '/slug',
      message:
        'Isi slug 1 sampai 80 karakter dengan huruf kecil, angka, dan tanda hubung (contoh: poster-konser-a3).',
    })
  }
  if (!draft.summary.trim() || exceedsCodePointLimit(draft.summary, 500)) {
    issues.push({
      code: 'invalid_request',
      fieldId: 'field-service-summary',
      message: 'Isi ringkasan singkat hasil utama layanan (maksimal 500 karakter).',
      pointer: '/summary',
    })
  }
  if (
    draft.serviceAgentGuidance !== null &&
    exceedsCodePointLimit(draft.serviceAgentGuidance, 4000)
  ) {
    issues.push({
      code: 'invalid_request',
      fieldId: 'field-service-agent-guidance',
      message: 'Panduan privat Commission Agent maksimal 4.000 karakter.',
      pointer: '/serviceAgentGuidance',
    })
  }
  if (draft.basePrice.currency !== workspaceCurrency) {
    issues.push({
      code: 'currency_mismatch',
      fieldId: 'field-base-price',
      message: `Mata uang harga dasar harus ${workspaceCurrency} sesuai ruang kerja.`,
      pointer: '/basePrice/currency',
    })
  } else if (!isSupportedIsoCurrency(draft.basePrice.currency)) {
    issues.push({
      code: 'invalid_terms_document',
      fieldId: 'field-base-price',
      message: `Kode mata uang ${draft.basePrice.currency} tidak didukung.`,
      pointer: '/basePrice/currency',
    })
  }
  if (!Number.isSafeInteger(draft.basePrice.amount) || draft.basePrice.amount < 0) {
    issues.push({
      code: 'invalid_request',
      fieldId: 'field-base-price',
      message: 'Harga dasar harus berupa bilangan bulat non-negatif.',
      pointer: '/basePrice/amount',
    })
  }
  if (
    !Number.isSafeInteger(draft.baseEstimatedTurnaroundWorkingDays) ||
    draft.baseEstimatedTurnaroundWorkingDays < 1
  ) {
    issues.push({
      code: 'invalid_request',
      fieldId: 'field-base-turnaround',
      message: 'Estimasi pengerjaan awal minimal 1 hari kerja.',
      pointer: '/baseEstimatedTurnaroundWorkingDays',
    })
  }
}

export function validateServiceDraft(
  draft: ServiceAuthoringDraft,
  workspaceDefault: WorkspaceDefaultPolicy,
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  validateBasicServiceFields(draft, workspaceDefault.currency, issues)

  const seenGroupIds = new Set<string>()
  const seenAddOnIds = new Set<string>()
  draft.addOnGroups.forEach((group, gIdx) => {
    if (seenGroupIds.has(group.groupId)) {
      issues.push({
        code: 'invalid_linked_form_choice',
        fieldId: `grp-label-${group.groupId}`,
        message: 'ID grup add-on tidak boleh duplikat.',
        pointer: `/addOnGroups/${gIdx}/groupId`,
      })
    }
    seenGroupIds.add(group.groupId)
    if (!group.label.trim()) {
      issues.push({
        code: 'invalid_request',
        fieldId: `grp-label-${group.groupId}`,
        message: 'Isi nama grup pilihan add-on.',
        pointer: `/addOnGroups/${gIdx}/label`,
      })
    }
    if (group.options.length === 0) {
      issues.push({
        code: 'invalid_request',
        fieldId: `grp-label-${group.groupId}`,
        message: `Grup "${group.label || 'tanpa nama'}" wajib memiliki minimal 1 opsi.`,
        pointer: `/addOnGroups/${gIdx}/options`,
      })
    }
    group.options.forEach((opt, oIdx) =>
      validateAddOnOption(draft, workspaceDefault.currency, opt, gIdx, oIdx, seenAddOnIds, issues),
    )
  })

  validatePolicyDraftFields(draft, workspaceDefault, issues)
  validateRequestFormAndLinks(draft.addOnGroups, draft.requestFormConfig, issues)
  return issues
}

export function buildCreateWorkspaceServicePayload(
  draft: ServiceAuthoringDraft,
): CreateWorkspaceServiceRequest {
  return {
    name: draft.name.trim(),
    addOnGroups: structuredClone(draft.addOnGroups),
    baseEstimatedTurnaroundWorkingDays: draft.baseEstimatedTurnaroundWorkingDays,
    basePrice: { ...draft.basePrice },
    policyConfiguration: structuredClone(draft.policyConfiguration),
    serviceIntakeOpen: draft.serviceIntakeOpen,
    slug: draft.slug.trim(),
    summary: draft.summary.trim(),
    requestFormConfig: {
      fields: structuredClone(draft.requestFormConfig.fields),
      schemaVersion: 2,
    },
    serviceAgentGuidance:
      draft.serviceAgentGuidance && draft.serviceAgentGuidance.trim().length > 0
        ? draft.serviceAgentGuidance.trim()
        : null,
  }
}

export function buildUpdateWorkspaceServicePatch(
  persisted: AuthorizedServiceAuthoringRecord,
  draft: ServiceAuthoringDraft,
): UpdateWorkspaceServiceRequest | null {
  const patch: Record<string, unknown> = {}

  if (draft.name.trim() !== persisted.name) patch.name = draft.name.trim()
  if (draft.slug.trim() !== persisted.slug) patch.slug = draft.slug.trim()
  if (draft.summary.trim() !== persisted.summary) patch.summary = draft.summary.trim()
  if (draft.serviceIntakeOpen !== persisted.serviceIntakeOpen) {
    patch.serviceIntakeOpen = draft.serviceIntakeOpen
  }
  if (
    draft.basePrice.amount !== persisted.pricingBasis.basePrice.amount ||
    draft.basePrice.currency !== persisted.pricingBasis.basePrice.currency
  ) {
    patch.basePrice = { ...draft.basePrice }
  }
  if (
    draft.baseEstimatedTurnaroundWorkingDays !==
    persisted.pricingBasis.baseEstimatedTurnaroundWorkingDays
  ) {
    patch.baseEstimatedTurnaroundWorkingDays = draft.baseEstimatedTurnaroundWorkingDays
  }

  const addOnsChanged = !jsonEqual(draft.addOnGroups, persisted.pricingBasis.addOnGroups)
  const formChanged = !jsonEqual(draft.requestFormConfig.fields, persisted.requestForm.fields)
  if (addOnsChanged) {
    patch.addOnGroups = structuredClone(draft.addOnGroups)
  }
  if (addOnsChanged || formChanged) {
    patch.requestFormConfig = {
      fields: structuredClone(draft.requestFormConfig.fields),
      schemaVersion: 2,
    }
  }
  if (!jsonEqual(draft.policyConfiguration, persisted.policyConfiguration)) {
    patch.policyConfiguration = structuredClone(draft.policyConfiguration)
  }

  const normalizedGuidance =
    draft.serviceAgentGuidance && draft.serviceAgentGuidance.trim().length > 0
      ? draft.serviceAgentGuidance.trim()
      : null
  if (normalizedGuidance !== persisted.serviceAgentGuidance) {
    patch.serviceAgentGuidance = normalizedGuidance
  }

  if (Object.keys(patch).length === 0) return null

  return {
    expectedServiceRevision: persisted.serviceRevision,
    ...(patch as Omit<UpdateWorkspaceServiceRequest, 'expectedServiceRevision'>),
  }
}

export function buildWorkspaceDefaultPolicyPatch(
  persisted: WorkspaceDefaultPolicy,
  draft: {
    readonly includedRevisionCount: number
    readonly offeredUsageRights: string
    readonly privatePolicyGuidance: string | null
    readonly publicDesignerName: string
    readonly termsDocument: LexicalTermsDocument
  },
): WorkspaceDefaultPolicyPatch | null {
  const patch: Record<string, unknown> = {}

  if (draft.publicDesignerName.trim() !== persisted.publicDesignerName) {
    patch.publicDesignerName = draft.publicDesignerName.trim()
  }
  if (draft.includedRevisionCount !== persisted.includedRevisionCount) {
    patch.includedRevisionCount = draft.includedRevisionCount
  }
  if (draft.offeredUsageRights.trim() !== persisted.offeredUsageRights) {
    patch.offeredUsageRights = draft.offeredUsageRights.trim()
  }
  if (!jsonEqual(draft.termsDocument, persisted.termsDocument)) {
    patch.termsDocument = structuredClone(draft.termsDocument)
  }
  const guidance =
    draft.privatePolicyGuidance && draft.privatePolicyGuidance.trim().length > 0
      ? draft.privatePolicyGuidance.trim()
      : null
  if (guidance !== persisted.privatePolicyGuidance) {
    patch.privatePolicyGuidance = guidance
  }

  if (Object.keys(patch).length === 0) return null

  return {
    expectedPolicyRevision: persisted.policyRevision,
    ...(patch as Omit<WorkspaceDefaultPolicyPatch, 'expectedPolicyRevision'>),
  }
}

export type ServiceConflictFieldKey =
  | 'name'
  | 'slug'
  | 'summary'
  | 'serviceIntakeOpen'
  | 'basePrice'
  | 'baseEstimatedTurnaroundWorkingDays'
  | 'addOnGroupsAndForm'
  | 'policyConfiguration.includedRevisionCount'
  | 'policyConfiguration.offeredUsageRights'
  | 'policyConfiguration.termsDocument'
  | 'policyConfiguration.privatePolicyGuidance'
  | 'serviceAgentGuidance'

export interface ServiceConflictReconciliationResult {
  readonly adoptedServerFields: readonly ServiceConflictFieldKey[]
  readonly collidingFields: readonly ServiceConflictFieldKey[]
  readonly mergedDraft: ServiceAuthoringDraft
}

function normalizeOptionalGuidance(value: string | null): string | null {
  if (value === null) return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function reconcileAtomicField<T>(
  originVal: T,
  latestVal: T,
  currentVal: T,
  isEqual: (a: T, b: T) => boolean,
): { readonly kind: 'adopted' | 'colliding' | 'kept'; readonly value: T } {
  const localChanged = !isEqual(currentVal, originVal)
  const serverChanged = !isEqual(latestVal, originVal)
  if (!localChanged && serverChanged) {
    return { kind: 'adopted', value: latestVal }
  }
  if (localChanged && serverChanged && !isEqual(currentVal, latestVal)) {
    return { kind: 'colliding', value: currentVal }
  }
  return { kind: 'kept', value: currentVal }
}

function jsonEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== typeof b || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, idx) => jsonEqual(item, b[idx]))
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const recA = a as Record<string, unknown>
    const recB = b as Record<string, unknown>
    const keysA = Object.keys(recA).filter(k => recA[k] !== undefined)
    const keysB = Object.keys(recB).filter(k => recB[k] !== undefined)
    if (keysA.length !== keysB.length) return false
    return keysA.every(k => Object.hasOwn(recB, k) && jsonEqual(recA[k], recB[k]))
  }
  return false
}

/**
 * Performs 3-way field-level reconciliation when the Designer chooses "keep draft" after a 409
 * `service_revision_conflict`. Untouched fields adopt concurrent server updates so retrying Save
 * never silently clobbers another tab's edits; overlapping edits on the same field are reported as
 * explicit collisions.
 */
export function reconcileServiceDraftWithLatest(
  origin: AuthorizedServiceAuthoringRecord,
  latest: AuthorizedServiceAuthoringRecord,
  currentDraft: ServiceAuthoringDraft,
): ServiceConflictReconciliationResult {
  const adoptedServerFields: ServiceConflictFieldKey[] = []
  const collidingFields: ServiceConflictFieldKey[] = []
  const originDraft = draftFromAuthorizedService(origin)
  const latestDraft = draftFromAuthorizedService(latest)

  const recordOutcome = (key: ServiceConflictFieldKey, kind: 'adopted' | 'colliding' | 'kept') => {
    if (kind === 'adopted') adoptedServerFields.push(key)
    else if (kind === 'colliding') collidingFields.push(key)
  }

  const nameRes = reconcileAtomicField(
    originDraft.name,
    latestDraft.name,
    currentDraft.name,
    (a, b) => a.trim() === b.trim(),
  )
  recordOutcome('name', nameRes.kind)

  const slugRes = reconcileAtomicField(
    originDraft.slug,
    latestDraft.slug,
    currentDraft.slug,
    (a, b) => a.trim() === b.trim(),
  )
  recordOutcome('slug', slugRes.kind)

  const summaryRes = reconcileAtomicField(
    originDraft.summary,
    latestDraft.summary,
    currentDraft.summary,
    (a, b) => a.trim() === b.trim(),
  )
  recordOutcome('summary', summaryRes.kind)

  const intakeRes = reconcileAtomicField(
    originDraft.serviceIntakeOpen,
    latestDraft.serviceIntakeOpen,
    currentDraft.serviceIntakeOpen,
    (a, b) => a === b,
  )
  recordOutcome('serviceIntakeOpen', intakeRes.kind)

  const basePriceRes = reconcileAtomicField(
    originDraft.basePrice,
    latestDraft.basePrice,
    currentDraft.basePrice,
    (a, b) => a.amount === b.amount && a.currency === b.currency,
  )
  recordOutcome('basePrice', basePriceRes.kind)

  const turnaroundRes = reconcileAtomicField(
    originDraft.baseEstimatedTurnaroundWorkingDays,
    latestDraft.baseEstimatedTurnaroundWorkingDays,
    currentDraft.baseEstimatedTurnaroundWorkingDays,
    (a, b) => a === b,
  )
  recordOutcome('baseEstimatedTurnaroundWorkingDays', turnaroundRes.kind)

  const addOnUnitRes = reconcileAtomicField(
    { addOnGroups: originDraft.addOnGroups, requestFormConfig: originDraft.requestFormConfig },
    { addOnGroups: latestDraft.addOnGroups, requestFormConfig: latestDraft.requestFormConfig },
    { addOnGroups: currentDraft.addOnGroups, requestFormConfig: currentDraft.requestFormConfig },
    jsonEqual,
  )
  recordOutcome('addOnGroupsAndForm', addOnUnitRes.kind)

  const revPolicyRes = reconcileAtomicField(
    originDraft.policyConfiguration.includedRevisionCount,
    latestDraft.policyConfiguration.includedRevisionCount,
    currentDraft.policyConfiguration.includedRevisionCount,
    jsonEqual,
  )
  recordOutcome('policyConfiguration.includedRevisionCount', revPolicyRes.kind)

  const rightsPolicyRes = reconcileAtomicField(
    originDraft.policyConfiguration.offeredUsageRights,
    latestDraft.policyConfiguration.offeredUsageRights,
    currentDraft.policyConfiguration.offeredUsageRights,
    jsonEqual,
  )
  recordOutcome('policyConfiguration.offeredUsageRights', rightsPolicyRes.kind)

  const termsPolicyRes = reconcileAtomicField(
    originDraft.policyConfiguration.termsDocument,
    latestDraft.policyConfiguration.termsDocument,
    currentDraft.policyConfiguration.termsDocument,
    jsonEqual,
  )
  recordOutcome('policyConfiguration.termsDocument', termsPolicyRes.kind)

  const privatePolicyRes = reconcileAtomicField(
    originDraft.policyConfiguration.privatePolicyGuidance,
    latestDraft.policyConfiguration.privatePolicyGuidance,
    currentDraft.policyConfiguration.privatePolicyGuidance,
    jsonEqual,
  )
  recordOutcome('policyConfiguration.privatePolicyGuidance', privatePolicyRes.kind)

  const agentGuidanceRes = reconcileAtomicField(
    originDraft.serviceAgentGuidance,
    latestDraft.serviceAgentGuidance,
    currentDraft.serviceAgentGuidance,
    (a, b) => normalizeOptionalGuidance(a) === normalizeOptionalGuidance(b),
  )
  recordOutcome('serviceAgentGuidance', agentGuidanceRes.kind)

  return {
    adoptedServerFields,
    collidingFields,
    mergedDraft: {
      name: nameRes.value,
      addOnGroups: structuredClone(addOnUnitRes.value.addOnGroups),
      baseEstimatedTurnaroundWorkingDays: turnaroundRes.value,
      basePrice: { ...basePriceRes.value },
      requestFormConfig: structuredClone(addOnUnitRes.value.requestFormConfig),
      serviceAgentGuidance: agentGuidanceRes.value,
      serviceIntakeOpen: intakeRes.value,
      slug: slugRes.value,
      summary: summaryRes.value,
      policyConfiguration: {
        includedRevisionCount: structuredClone(revPolicyRes.value),
        offeredUsageRights: structuredClone(rightsPolicyRes.value),
        privatePolicyGuidance: structuredClone(privatePolicyRes.value),
        termsDocument: structuredClone(termsPolicyRes.value),
      },
    },
  }
}

export function applyServerFieldsToServiceDraft(
  draft: ServiceAuthoringDraft,
  latest: AuthorizedServiceAuthoringRecord,
  fields: readonly ServiceConflictFieldKey[],
): ServiceAuthoringDraft {
  const latestDraft = draftFromAuthorizedService(latest)
  const fieldSet = new Set(fields)
  return {
    name: fieldSet.has('name') ? latestDraft.name : draft.name,
    basePrice: fieldSet.has('basePrice') ? { ...latestDraft.basePrice } : draft.basePrice,
    slug: fieldSet.has('slug') ? latestDraft.slug : draft.slug,
    summary: fieldSet.has('summary') ? latestDraft.summary : draft.summary,
    addOnGroups: fieldSet.has('addOnGroupsAndForm')
      ? structuredClone(latestDraft.addOnGroups)
      : draft.addOnGroups,
    baseEstimatedTurnaroundWorkingDays: fieldSet.has('baseEstimatedTurnaroundWorkingDays')
      ? latestDraft.baseEstimatedTurnaroundWorkingDays
      : draft.baseEstimatedTurnaroundWorkingDays,
    policyConfiguration: {
      includedRevisionCount: fieldSet.has('policyConfiguration.includedRevisionCount')
        ? structuredClone(latestDraft.policyConfiguration.includedRevisionCount)
        : draft.policyConfiguration.includedRevisionCount,
      offeredUsageRights: fieldSet.has('policyConfiguration.offeredUsageRights')
        ? structuredClone(latestDraft.policyConfiguration.offeredUsageRights)
        : draft.policyConfiguration.offeredUsageRights,
      privatePolicyGuidance: fieldSet.has('policyConfiguration.privatePolicyGuidance')
        ? structuredClone(latestDraft.policyConfiguration.privatePolicyGuidance)
        : draft.policyConfiguration.privatePolicyGuidance,
      termsDocument: fieldSet.has('policyConfiguration.termsDocument')
        ? structuredClone(latestDraft.policyConfiguration.termsDocument)
        : draft.policyConfiguration.termsDocument,
    },
    requestFormConfig: fieldSet.has('addOnGroupsAndForm')
      ? structuredClone(latestDraft.requestFormConfig)
      : draft.requestFormConfig,
    serviceAgentGuidance: fieldSet.has('serviceAgentGuidance')
      ? latestDraft.serviceAgentGuidance
      : draft.serviceAgentGuidance,
    serviceIntakeOpen: fieldSet.has('serviceIntakeOpen')
      ? latestDraft.serviceIntakeOpen
      : draft.serviceIntakeOpen,
  }
}

export interface WorkspaceDefaultDraftValues {
  readonly includedRevisionCount: number
  readonly offeredUsageRights: string
  readonly privatePolicyGuidance: string
  readonly publicDesignerName: string
  readonly termsDocument: LexicalTermsDocument
}

export type WorkspaceDefaultConflictFieldKey =
  | 'publicDesignerName'
  | 'includedRevisionCount'
  | 'offeredUsageRights'
  | 'termsDocument'
  | 'privatePolicyGuidance'

export interface WorkspaceDefaultConflictReconciliationResult {
  readonly adoptedServerFields: readonly WorkspaceDefaultConflictFieldKey[]
  readonly collidingFields: readonly WorkspaceDefaultConflictFieldKey[]
  readonly mergedDraft: WorkspaceDefaultDraftValues
}

export function reconcileWorkspaceDefaultDraftWithLatest(
  origin: WorkspaceDefaultPolicy,
  latest: WorkspaceDefaultPolicy,
  currentDraft: WorkspaceDefaultDraftValues,
): WorkspaceDefaultConflictReconciliationResult {
  const adoptedServerFields: WorkspaceDefaultConflictFieldKey[] = []
  const collidingFields: WorkspaceDefaultConflictFieldKey[] = []

  const recordOutcome = (
    key: WorkspaceDefaultConflictFieldKey,
    kind: 'adopted' | 'colliding' | 'kept',
  ) => {
    if (kind === 'adopted') adoptedServerFields.push(key)
    else if (kind === 'colliding') collidingFields.push(key)
  }

  const nameRes = reconcileAtomicField(
    origin.publicDesignerName,
    latest.publicDesignerName,
    currentDraft.publicDesignerName,
    (a, b) => a.trim() === b.trim(),
  )
  recordOutcome('publicDesignerName', nameRes.kind)

  const revRes = reconcileAtomicField(
    origin.includedRevisionCount,
    latest.includedRevisionCount,
    currentDraft.includedRevisionCount,
    (a, b) => a === b,
  )
  recordOutcome('includedRevisionCount', revRes.kind)

  const rightsRes = reconcileAtomicField(
    origin.offeredUsageRights,
    latest.offeredUsageRights,
    currentDraft.offeredUsageRights,
    (a, b) => a.trim() === b.trim(),
  )
  recordOutcome('offeredUsageRights', rightsRes.kind)

  const termsRes = reconcileAtomicField(
    origin.termsDocument,
    latest.termsDocument,
    currentDraft.termsDocument,
    jsonEqual,
  )
  recordOutcome('termsDocument', termsRes.kind)

  const guidanceRes = reconcileAtomicField(
    origin.privatePolicyGuidance ?? '',
    latest.privatePolicyGuidance ?? '',
    currentDraft.privatePolicyGuidance,
    (a, b) => a.trim() === b.trim(),
  )
  recordOutcome('privatePolicyGuidance', guidanceRes.kind)

  return {
    adoptedServerFields,
    collidingFields,
    mergedDraft: {
      includedRevisionCount: revRes.value,
      offeredUsageRights: rightsRes.value,
      privatePolicyGuidance: guidanceRes.value,
      publicDesignerName: nameRes.value,
      termsDocument: structuredClone(termsRes.value),
    },
  }
}

export function applyServerFieldsToWorkspaceDefaultDraft(
  draft: WorkspaceDefaultDraftValues,
  latest: WorkspaceDefaultPolicy,
  fields: readonly WorkspaceDefaultConflictFieldKey[],
): WorkspaceDefaultDraftValues {
  const fieldSet = new Set(fields)
  return {
    includedRevisionCount: fieldSet.has('includedRevisionCount')
      ? latest.includedRevisionCount
      : draft.includedRevisionCount,
    offeredUsageRights: fieldSet.has('offeredUsageRights')
      ? latest.offeredUsageRights
      : draft.offeredUsageRights,
    privatePolicyGuidance: fieldSet.has('privatePolicyGuidance')
      ? (latest.privatePolicyGuidance ?? '')
      : draft.privatePolicyGuidance,
    publicDesignerName: fieldSet.has('publicDesignerName')
      ? latest.publicDesignerName
      : draft.publicDesignerName,
    termsDocument: fieldSet.has('termsDocument')
      ? structuredClone(latest.termsDocument)
      : draft.termsDocument,
  }
}
