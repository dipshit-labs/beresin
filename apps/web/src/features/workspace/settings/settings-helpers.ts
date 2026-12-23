import type {
  CalendarException,
  DayOfWeek,
  ServicePolicy,
  WorkingPeriod,
  WorkspacePatch,
} from '@/lib/api'

import {
  datetimeLocalToIso,
  parseInputToMoneyAmount,
  validateCalendarExceptions,
  validateServicePolicy,
  validateWorkingHours,
} from '@/lib/catalog-helpers'

export interface WorkingPeriodDraft {
  readonly dayOfWeek: DayOfWeek
  readonly endTime: string
  readonly id: string
  readonly startTime: string
}

export interface CalendarExceptionDraft {
  readonly endsAtLocal: string
  readonly id: string
  readonly startsAtLocal: string
}

export interface WorkspaceSettingsFormInput {
  readonly capacityLimitEnabled: boolean
  readonly capacitySoftLimitInput: string
  readonly currency: string
  readonly exceptions: readonly CalendarExceptionDraft[]
  readonly extraRevisionEnabled: boolean
  readonly extraRevisionPriceInput: string
  readonly includedRevisionsInput: string
  readonly intakeOpen: boolean
  readonly policyTerms: string
  readonly timeZone: string
  readonly workingHours: readonly WorkingPeriodDraft[]
}

function collectPolicyValidation(
  input: WorkspaceSettingsFormInput,
  errors: Record<string, string>,
): ServicePolicy {
  const includedRevisions = Number.parseInt(input.includedRevisionsInput.trim(), 10)
  if (!Number.isInteger(includedRevisions) || includedRevisions < 0) {
    errors['defaultServicePolicy.includedRevisions'] =
      'Jumlah revisi termasuk harus bilangan bulat 0 atau lebih.'
  }

  let extraRevisionPrice: number | undefined
  if (input.extraRevisionEnabled) {
    const parsedExtra = parseInputToMoneyAmount(input.extraRevisionPriceInput, input.currency)
    if (parsedExtra === null) {
      errors['defaultServicePolicy.extraRevisionPrice'] =
        'Masukkan nominal biaya revisi tambahan yang valid (0 atau lebih).'
    } else {
      extraRevisionPrice = parsedExtra
    }
  }

  const policy: ServicePolicy = {
    ...(extraRevisionPrice !== undefined ? { extraRevisionPrice } : {}),
    includedRevisions: Number.isInteger(includedRevisions) ? includedRevisions : 0,
    terms: input.policyTerms.trim(),
  }

  for (const issue of validateServicePolicy(policy, 'defaultServicePolicy')) {
    if (!(issue.path in errors)) {
      errors[issue.path] = issue.message
    }
  }
  return policy
}

export function validateWorkspaceSettingsForm(input: WorkspaceSettingsFormInput): {
  readonly errors: Record<string, string>
  readonly patch?: WorkspacePatch
} {
  const errors: Record<string, string> = {}

  const workingPeriods: WorkingPeriod[] = input.workingHours.map(item => ({
    dayOfWeek: item.dayOfWeek,
    endTime: item.endTime,
    startTime: item.startTime,
  }))
  for (const issue of validateWorkingHours(workingPeriods)) {
    if (!(issue.path in errors)) {
      errors[issue.path] = issue.message
    }
  }

  const calendarExceptions: CalendarException[] = input.exceptions.map(item => ({
    endsAt: datetimeLocalToIso(item.endsAtLocal),
    startsAt: datetimeLocalToIso(item.startsAtLocal),
  }))
  for (const issue of validateCalendarExceptions(calendarExceptions)) {
    if (!(issue.path in errors)) {
      errors[issue.path] = issue.message
    }
  }

  let capacitySoftLimit: number | null = null
  if (input.capacityLimitEnabled) {
    const parsedLimit = Number.parseInt(input.capacitySoftLimitInput.trim(), 10)
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
      errors.capacitySoftLimit = 'Masukkan angka bulat minimal 1 untuk batas kapasitas lunak.'
    } else {
      capacitySoftLimit = parsedLimit
    }
  }

  const defaultServicePolicy = collectPolicyValidation(input, errors)

  if (Object.keys(errors).length > 0) {
    return { errors }
  }

  return {
    errors: {},
    patch: {
      calendarExceptions,
      capacitySoftLimit,
      currency: input.currency,
      defaultServicePolicy,
      intakeOpen: input.intakeOpen,
      timeZone: input.timeZone,
      workingHours: workingPeriods,
    },
  }
}
