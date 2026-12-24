import type {
  CalendarException,
  DayOfWeek,
  ServicePolicy,
  WorkingPeriod,
  Workspace,
  WorkspacePatch,
} from '@/lib/api'

import {
  datetimeLocalToIso,
  parseInputToMoneyAmount,
  parseNonNegativeIntegerInput,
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
  readonly endsAtDirty: boolean
  readonly endsAtLocal: string
  readonly id: string
  readonly originalEndsAt?: string
  readonly originalStartsAt?: string
  readonly startsAtDirty: boolean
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
  const includedRevisions = parseNonNegativeIntegerInput(input.includedRevisionsInput)
  if (includedRevisions === null) {
    errors['defaultServicePolicy.includedRevisions'] =
      'Jumlah revisi termasuk harus bilangan bulat 0 atau lebih.'
  }

  let extraRevisionPrice: number | undefined
  if (input.extraRevisionEnabled) {
    const parsedExtra = parseInputToMoneyAmount(input.extraRevisionPriceInput, input.currency)
    if (parsedExtra === null) {
      errors['defaultServicePolicy.extraRevisionPrice'] =
        'Masukkan nominal biaya revisi tambahan yang valid sesuai presisi mata uang (0 atau lebih).'
    } else {
      extraRevisionPrice = parsedExtra
    }
  }

  const policy: ServicePolicy = {
    ...(extraRevisionPrice !== undefined ? { extraRevisionPrice } : {}),
    includedRevisions: includedRevisions ?? 0,
    terms: input.policyTerms.trim(),
  }

  for (const issue of validateServicePolicy(policy, 'defaultServicePolicy')) {
    if (!(issue.path in errors)) {
      errors[issue.path] = issue.message
    }
  }
  return policy
}

function resolveCalendarExceptions(
  exceptions: readonly CalendarExceptionDraft[],
  timeZone: string,
): CalendarException[] {
  return exceptions.map(item => ({
    endsAt:
      !item.endsAtDirty && item.originalEndsAt
        ? item.originalEndsAt
        : datetimeLocalToIso(item.endsAtLocal, timeZone),
    startsAt:
      !item.startsAtDirty && item.originalStartsAt
        ? item.originalStartsAt
        : datetimeLocalToIso(item.startsAtLocal, timeZone),
  }))
}

function areJsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function buildMinimalWorkspacePatch(
  baseline: Workspace,
  candidate: Required<WorkspacePatch>,
): WorkspacePatch {
  return {
    ...(areJsonEqual(baseline.calendarExceptions, candidate.calendarExceptions)
      ? {}
      : { calendarExceptions: candidate.calendarExceptions }),
    ...(baseline.capacitySoftLimit === candidate.capacitySoftLimit
      ? {}
      : { capacitySoftLimit: candidate.capacitySoftLimit }),
    ...(baseline.currency === candidate.currency ? {} : { currency: candidate.currency }),
    ...(areJsonEqual(baseline.defaultServicePolicy, candidate.defaultServicePolicy)
      ? {}
      : { defaultServicePolicy: candidate.defaultServicePolicy }),
    ...(baseline.intakeOpen === candidate.intakeOpen ? {} : { intakeOpen: candidate.intakeOpen }),
    ...(baseline.timeZone === candidate.timeZone ? {} : { timeZone: candidate.timeZone }),
    ...(areJsonEqual(baseline.workingHours, candidate.workingHours)
      ? {}
      : { workingHours: candidate.workingHours }),
  }
}

export function validateWorkspaceSettingsForm(
  input: WorkspaceSettingsFormInput,
  baseline?: Workspace,
): {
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

  const calendarExceptions = resolveCalendarExceptions(input.exceptions, input.timeZone)
  for (const issue of validateCalendarExceptions(calendarExceptions)) {
    if (!(issue.path in errors)) {
      errors[issue.path] = issue.message
    }
  }

  let capacitySoftLimit: number | null = null
  if (input.capacityLimitEnabled) {
    const parsedLimit = parseNonNegativeIntegerInput(input.capacitySoftLimitInput)
    if (parsedLimit === null || parsedLimit < 1) {
      errors.capacitySoftLimit = 'Masukkan angka bulat minimal 1 untuk batas kapasitas lunak.'
    } else {
      capacitySoftLimit = parsedLimit
    }
  }

  const defaultServicePolicy = collectPolicyValidation(input, errors)

  if (Object.keys(errors).length > 0) {
    return { errors }
  }

  const fullPatch: Required<WorkspacePatch> = {
    calendarExceptions,
    capacitySoftLimit,
    currency: input.currency,
    defaultServicePolicy,
    intakeOpen: input.intakeOpen,
    timeZone: input.timeZone,
    workingHours: workingPeriods,
  }

  return {
    errors: {},
    patch: baseline ? buildMinimalWorkspacePatch(baseline, fullPatch) : fullPatch,
  }
}
