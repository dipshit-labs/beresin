import type {
  AddOn,
  BriefQuestion,
  BriefQuestionType,
  Fee,
  PolicySelection,
  Service,
  ServiceCreate,
  ServicePolicy,
  Workspace,
} from '@/lib/api'

import {
  basisPointsToPercent,
  isValidSlug,
  moneyAmountToInputString,
  parseInputToMoneyAmount,
  parseNonNegativeIntegerInput,
  percentToBasisPoints,
  validateAddOns,
  validateBriefQuestions,
  validateServicePolicy,
} from '@/lib/catalog-helpers'

export interface FeeDraft {
  readonly amountInput: string
  readonly enabled: boolean
  readonly percentInput: string
  readonly type: 'fixed' | 'percentage'
}

export interface AddOnDraft {
  readonly id: string
  readonly key: string
  readonly keyTouched: boolean
  readonly label: string
  readonly priceInput: string
}

export interface PolicySelectionDraft {
  readonly extraRevisionEnabled: boolean
  readonly extraRevisionPriceInput: string
  readonly includedRevisionsInput: string
  readonly source: 'workspaceDefault' | 'serviceSpecific'
  readonly terms: string
}

export interface MilestoneDraft {
  readonly id: string
  readonly label: string
}

export interface QuestionOptionDraft {
  readonly id: string
  readonly value: string
}

export interface BriefQuestionDraft {
  readonly id: string
  readonly key: string
  readonly keyTouched: boolean
  readonly options: readonly QuestionOptionDraft[]
  readonly prompt: string
  readonly required: boolean
  readonly type: BriefQuestionType
}

export interface ServiceFormState {
  readonly addOns: AddOnDraft[]
  readonly basePriceInput: string
  readonly briefQuestions: BriefQuestionDraft[]
  readonly commercialUsageFee: FeeDraft
  readonly defaultMilestones: MilestoneDraft[]
  readonly description: string
  readonly estimatedTurnaroundInput: string
  readonly intakeOpen: boolean
  readonly policy: PolicySelectionDraft
  readonly rushFee: FeeDraft
  readonly slug: string
  readonly slugTouched: boolean
  readonly title: string
}

export function feeToDraft(fee: Fee | null, currency: string): FeeDraft {
  if (!fee) {
    return {
      type: 'percentage',
      amountInput: '',
      enabled: false,
      percentInput: '20',
    }
  }

  if (fee.type === 'fixed') {
    return {
      type: 'fixed',
      amountInput: moneyAmountToInputString(fee.amount, currency),
      enabled: true,
      percentInput: '20',
    }
  }

  return {
    type: 'percentage',
    amountInput: '',
    enabled: true,
    percentInput: String(basisPointsToPercent(fee.basisPoints)),
  }
}

export function parseFeeDraft(
  draft: FeeDraft,
  currency: string,
  allowDisabled: boolean,
): { error?: string; fee?: Fee | null } {
  if (allowDisabled && !draft.enabled) {
    return { fee: null }
  }

  if (draft.type === 'fixed') {
    const parsedAmount = parseInputToMoneyAmount(draft.amountInput, currency)
    if (parsedAmount === null) {
      return { error: 'Masukkan nominal biaya tetap yang valid (0 atau lebih).' }
    }
    return { fee: { type: 'fixed', amount: parsedAmount } }
  }

  const cleanedPercent = draft.percentInput.trim().replaceAll(',', '.')
  if (!cleanedPercent || !/^\d+(?:\.\d{1,2})?$/.test(cleanedPercent)) {
    return { error: 'Masukkan persentase yang valid (mis. 15 atau 12.5).' }
  }
  const percent = Number(cleanedPercent)
  if (!Number.isFinite(percent) || percent < 0) {
    return { error: 'Persentase harus bernilai 0% atau lebih.' }
  }

  const basisPoints = percentToBasisPoints(percent)
  if (!Number.isSafeInteger(basisPoints) || basisPoints < 0) {
    return { error: 'Persentase melebihi batas bilangan bulat yang didukung.' }
  }

  return {
    fee: {
      type: 'percentage',
      basisPoints,
    },
  }
}

function createInitialPolicyDraft(service: Service | null, currency: string): PolicySelectionDraft {
  if (service?.policySelection.source === 'serviceSpecific') {
    const specific = service.policySelection.policy
    return {
      extraRevisionEnabled: specific.extraRevisionPrice !== undefined,
      includedRevisionsInput: String(specific.includedRevisions),
      source: 'serviceSpecific',
      terms: specific.terms,
      extraRevisionPriceInput:
        specific.extraRevisionPrice !== undefined
          ? moneyAmountToInputString(specific.extraRevisionPrice, currency)
          : '',
    }
  }

  return {
    extraRevisionEnabled: false,
    extraRevisionPriceInput: '',
    includedRevisionsInput: '2',
    source: 'workspaceDefault',
    terms: '',
  }
}

export function createInitialServiceFormState(
  service: Service | null,
  workspace: Workspace,
): ServiceFormState {
  const currency = service?.currency ?? workspace.currency

  if (!service) {
    return {
      addOns: [],
      basePriceInput: '',
      briefQuestions: [],
      description: '',
      estimatedTurnaroundInput: '5',
      intakeOpen: true,
      policy: createInitialPolicyDraft(null, currency),
      slug: '',
      slugTouched: false,
      title: '',
      commercialUsageFee: {
        type: 'percentage',
        amountInput: '',
        enabled: true,
        percentInput: '30',
      },
      defaultMilestones: [
        { id: 'ms-default-1', label: 'Sketsa' },
        { id: 'ms-default-2', label: 'Pewarnaan' },
        { id: 'ms-default-3', label: 'Penyerahan' },
      ],
      rushFee: {
        type: 'percentage',
        amountInput: '',
        enabled: false,
        percentInput: '20',
      },
    }
  }

  return {
    basePriceInput: moneyAmountToInputString(service.basePrice, currency),
    commercialUsageFee: feeToDraft(service.commercialUsageFee, currency),
    description: service.description,
    estimatedTurnaroundInput: String(service.estimatedTurnaroundDays),
    intakeOpen: service.intakeOpen,
    policy: createInitialPolicyDraft(service, currency),
    rushFee: feeToDraft(service.rushFee, currency),
    slug: service.slug,
    slugTouched: true,
    title: service.title,
    addOns: service.addOns.map((item, index) => ({
      id: `init-addon-${item.key}-${index}`,
      key: item.key,
      keyTouched: true,
      label: item.label,
      priceInput: moneyAmountToInputString(item.price, currency),
    })),
    briefQuestions: service.briefQuestions.map((question, index) => ({
      id: `init-q-${question.key}-${index}`,
      key: question.key,
      type: question.type,
      keyTouched: true,
      prompt: question.prompt,
      required: question.required,
      options:
        question.type === 'single_choice'
          ? question.options.map((value, optIndex) => ({
              id: `init-opt-${question.key}-${optIndex}`,
              value,
            }))
          : [
              { id: `init-opt-${question.key}-0`, value: '' },
              { id: `init-opt-${question.key}-1`, value: '' },
            ],
    })),
    defaultMilestones: service.defaultMilestoneLabels.map((label, index) => ({
      id: `init-ms-${index}-${label}`,
      label,
    })),
  }
}

function collectAddOns(
  drafts: readonly AddOnDraft[],
  currency: string,
  errors: Record<string, string>,
): AddOn[] {
  const addOns: AddOn[] = []
  drafts.forEach((draft, index) => {
    const parsedPrice = parseInputToMoneyAmount(draft.priceInput, currency)
    if (parsedPrice === null) {
      errors[`addOns.${index}.price`] = 'Masukkan harga add-on yang valid (0 atau lebih).'
    }
    addOns.push({
      key: draft.key.trim(),
      label: draft.label.trim(),
      price: parsedPrice ?? 0,
    })
  })
  for (const issue of validateAddOns(addOns)) {
    if (!(issue.path in errors)) {
      errors[issue.path] = issue.message
    }
  }
  return addOns
}

function collectBriefQuestions(
  drafts: readonly BriefQuestionDraft[],
  errors: Record<string, string>,
): BriefQuestion[] {
  const briefQuestions: BriefQuestion[] = drafts.map(draft => {
    if (draft.type === 'single_choice') {
      return {
        key: draft.key.trim(),
        type: 'single_choice',
        options: draft.options.map(opt => opt.value.trim()).filter(opt => opt.length > 0),
        prompt: draft.prompt.trim(),
        required: draft.required,
      }
    }
    return {
      key: draft.key.trim(),
      type: draft.type,
      prompt: draft.prompt.trim(),
      required: draft.required,
    }
  })
  for (const issue of validateBriefQuestions(briefQuestions)) {
    if (!(issue.path in errors)) {
      errors[issue.path] = issue.message
    }
  }
  return briefQuestions
}

function collectPolicySelection(
  policy: PolicySelectionDraft,
  currency: string,
  errors: Record<string, string>,
): PolicySelection {
  if (policy.source === 'workspaceDefault') {
    return { source: 'workspaceDefault' }
  }

  const includedRevisions = parseNonNegativeIntegerInput(policy.includedRevisionsInput)
  if (includedRevisions === null) {
    errors['policySelection.policy.includedRevisions'] =
      'Jumlah revisi termasuk harus bilangan bulat 0 atau lebih.'
  }

  let extraRevisionPrice: number | undefined
  if (policy.extraRevisionEnabled) {
    const parsedExtra = parseInputToMoneyAmount(policy.extraRevisionPriceInput, currency)
    if (parsedExtra === null) {
      errors['policySelection.policy.extraRevisionPrice'] =
        'Masukkan biaya revisi tambahan yang valid sesuai presisi mata uang (0 atau lebih).'
    } else {
      extraRevisionPrice = parsedExtra
    }
  }

  const specificPolicy: ServicePolicy = {
    ...(extraRevisionPrice !== undefined ? { extraRevisionPrice } : {}),
    includedRevisions: includedRevisions ?? 0,
    terms: policy.terms.trim(),
  }
  for (const issue of validateServicePolicy(specificPolicy, 'policySelection.policy')) {
    if (!(issue.path in errors)) {
      errors[issue.path] = issue.message
    }
  }
  return { policy: specificPolicy, source: 'serviceSpecific' }
}

export function buildValidatedServicePayload(
  state: ServiceFormState,
  currency: string,
): { readonly errors: Record<string, string>; readonly payload?: ServiceCreate } {
  const errors: Record<string, string> = {}

  const title = state.title.trim()
  if (!title) {
    errors.title = 'Judul layanan wajib diisi.'
  }

  const slug = state.slug.trim()
  if (!isValidSlug(slug)) {
    errors.slug =
      'Slug wajib diisi menggunakan huruf kecil, angka, dan tanda hubung (mis. ilustrasi-avatar).'
  }

  const description = state.description.trim()
  if (!description) {
    errors.description = 'Deskripsi singkat layanan wajib diisi.'
  }

  const basePrice = parseInputToMoneyAmount(state.basePriceInput, currency)
  if (basePrice === null) {
    errors.basePrice = 'Masukkan harga dasar yang valid (angka 0 atau lebih).'
  }

  const estimatedTurnaroundDays = parseNonNegativeIntegerInput(state.estimatedTurnaroundInput)
  if (estimatedTurnaroundDays === null || estimatedTurnaroundDays < 1) {
    errors.estimatedTurnaroundDays =
      'Estimasi pengerjaan harus bilangan bulat minimal 1 hari kerja.'
  }

  const commercialParsed = parseFeeDraft(state.commercialUsageFee, currency, false)
  if (commercialParsed.error || !commercialParsed.fee) {
    errors.commercialUsageFee = commercialParsed.error ?? 'Biaya hak komersial belum valid.'
  }

  const rushParsed = parseFeeDraft(state.rushFee, currency, true)
  if (rushParsed.error || rushParsed.fee === undefined) {
    errors.rushFee = rushParsed.error ?? 'Biaya pengerjaan cepat belum valid.'
  }

  const addOns = collectAddOns(state.addOns, currency, errors)
  const briefQuestions = collectBriefQuestions(state.briefQuestions, errors)
  const policySelection = collectPolicySelection(state.policy, currency, errors)
  const defaultMilestoneLabels = state.defaultMilestones
    .map(item => item.label.trim())
    .filter(label => label.length > 0)

  if (
    Object.keys(errors).length > 0 ||
    basePrice === null ||
    estimatedTurnaroundDays === null ||
    !commercialParsed.fee
  ) {
    return { errors }
  }

  return {
    errors: {},
    payload: {
      addOns,
      basePrice,
      briefQuestions,
      commercialUsageFee: commercialParsed.fee,
      defaultMilestoneLabels,
      description,
      estimatedTurnaroundDays,
      intakeOpen: state.intakeOpen,
      policySelection,
      rushFee: rushParsed.fee ?? null,
      slug,
      title,
    },
  }
}

function areValuesEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function buildMinimalServicePatch(
  existing: Service,
  next: ServiceCreate,
): Partial<ServiceCreate> {
  return {
    ...(areValuesEqual(existing.addOns, next.addOns ?? []) ? {} : { addOns: next.addOns }),
    ...(existing.basePrice === next.basePrice ? {} : { basePrice: next.basePrice }),
    ...(areValuesEqual(existing.briefQuestions, next.briefQuestions ?? [])
      ? {}
      : { briefQuestions: next.briefQuestions }),
    ...(areValuesEqual(existing.commercialUsageFee, next.commercialUsageFee)
      ? {}
      : { commercialUsageFee: next.commercialUsageFee }),
    ...(areValuesEqual(existing.defaultMilestoneLabels, next.defaultMilestoneLabels ?? [])
      ? {}
      : { defaultMilestoneLabels: next.defaultMilestoneLabels }),
    ...(existing.description === next.description ? {} : { description: next.description }),
    ...(existing.estimatedTurnaroundDays === next.estimatedTurnaroundDays
      ? {}
      : { estimatedTurnaroundDays: next.estimatedTurnaroundDays }),
    ...(existing.intakeOpen === next.intakeOpen ? {} : { intakeOpen: next.intakeOpen }),
    ...(areValuesEqual(existing.policySelection, next.policySelection)
      ? {}
      : { policySelection: next.policySelection }),
    ...(areValuesEqual(existing.rushFee, next.rushFee ?? null)
      ? {}
      : { rushFee: next.rushFee ?? null }),
    ...(existing.slug === next.slug ? {} : { slug: next.slug }),
    ...(existing.title === next.title ? {} : { title: next.title }),
  }
}
