import type {
  AddOn,
  BriefQuestion,
  CalendarException,
  DayOfWeek,
  Fee,
  MoneyAmount,
  ServicePolicy,
  WorkingPeriod,
} from './api/types'

import { formatCurrency, formatIdr } from './format'

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const MAX_SLUG_LENGTH = 80
export const MAX_BRIEF_QUESTIONS = 3

const START_TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const END_TIME_PATTERN = /^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/

export const DAY_OF_WEEK_LABELS: Readonly<Record<DayOfWeek, string>> = {
  friday: 'Jumat',
  monday: 'Senin',
  saturday: 'Sabtu',
  sunday: 'Minggu',
  thursday: 'Kamis',
  tuesday: 'Selasa',
  wednesday: 'Rabu',
}

export const DAY_OF_WEEK_OPTIONS: readonly { readonly label: string; readonly value: DayOfWeek }[] =
  [
    { label: 'Senin', value: 'monday' },
    { label: 'Selasa', value: 'tuesday' },
    { label: 'Rabu', value: 'wednesday' },
    { label: 'Kamis', value: 'thursday' },
    { label: 'Jumat', value: 'friday' },
    { label: 'Sabtu', value: 'saturday' },
    { label: 'Minggu', value: 'sunday' },
  ]

export const SUPPORTED_CURRENCY_OPTIONS = [
  { label: 'IDR — Rupiah Indonesia (Bawaan)', value: 'IDR' },
  { label: 'USD — Dolar Amerika Serikat', value: 'USD' },
  { label: 'SGD — Dolar Singapura', value: 'SGD' },
  { label: 'MYR — Ringgit Malaysia', value: 'MYR' },
  { label: 'EUR — Euro', value: 'EUR' },
  { label: 'GBP — Pound Sterling', value: 'GBP' },
  { label: 'AUD — Dolar Australia', value: 'AUD' },
  { label: 'JPY — Yen Jepang', value: 'JPY' },
] as const

export const SUPPORTED_TIME_ZONE_OPTIONS = [
  { label: 'Asia/Jakarta (WIB, UTC+7)', value: 'Asia/Jakarta' },
  { label: 'Asia/Makassar (WITA, UTC+8)', value: 'Asia/Makassar' },
  { label: 'Asia/Jayapura (WIT, UTC+9)', value: 'Asia/Jayapura' },
  { label: 'Asia/Singapore (UTC+8)', value: 'Asia/Singapore' },
  { label: 'Asia/Kuala_Lumpur (UTC+8)', value: 'Asia/Kuala_Lumpur' },
  { label: 'Asia/Tokyo (UTC+9)', value: 'Asia/Tokyo' },
  { label: 'UTC (UTC+0)', value: 'UTC' },
  { label: 'Europe/London', value: 'Europe/London' },
  { label: 'America/New_York', value: 'America/New_York' },
] as const

/**
 * Returns the number of ISO 4217 minor unit decimal digits used on the wire for `MoneyAmount`. Per
 * `contracts/messaging/v1/schemas/common.schema.json#/$defs/PricingAmount`, IDR always uses whole
 * rupiah (0 decimal digits).
 */
export function getCurrencyMinorUnitDigits(currency = 'IDR'): number {
  const normalized = currency.trim().toUpperCase() || 'IDR'
  if (normalized === 'IDR') {
    return 0
  }

  try {
    const resolved = new Intl.NumberFormat('en-US', {
      currency: normalized,
      style: 'currency',
    }).resolvedOptions()
    return resolved.maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

/**
 * Format a contract wire `MoneyAmount` according to its currency rules.
 *
 * - IDR: whole rupiah (`350000` -> `"Rp 350.000"`)
 * - Other ISO 4217 currencies: minor units converted to major units (`15000` USD -> `"US$150,00"`)
 */
export function formatMoneyAmount(amount: MoneyAmount, currency = 'IDR'): string {
  const normalized = currency.trim().toUpperCase() || 'IDR'
  if (normalized === 'IDR') {
    return formatIdr(amount)
  }

  if (!Number.isFinite(amount)) {
    return formatCurrency(0, normalized)
  }

  const digits = getCurrencyMinorUnitDigits(normalized)
  const majorAmount = digits === 0 ? Math.round(amount) : amount / 10 ** digits
  return formatCurrency(majorAmount, normalized)
}

/**
 * Convert a wire `MoneyAmount` to an editable numeric string in major units for form inputs.
 */
export function moneyAmountToInputString(amount: MoneyAmount, currency = 'IDR'): string {
  const digits = getCurrencyMinorUnitDigits(currency)
  if (digits === 0) {
    return String(Math.round(amount))
  }
  const major = amount / 10 ** digits
  return Number.isInteger(major) ? String(major) : major.toFixed(digits)
}

/**
 * Parse a designer's major-unit input string into a contract wire `MoneyAmount` integer. Returns
 * `null` when empty, negative, non-numeric, or outside safe integer bounds.
 */
export function parseInputToMoneyAmount(raw: string, currency = 'IDR'): MoneyAmount | null {
  const cleaned = raw.trim().replaceAll(',', '.')
  if (!cleaned) {
    return null
  }
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) {
    return null
  }

  const digits = getCurrencyMinorUnitDigits(currency)
  const parsed = Number(cleaned)
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null
  }

  const scaled = Math.round(parsed * 10 ** digits)
  if (!Number.isSafeInteger(scaled) || scaled < 0) {
    return null
  }
  return scaled
}

/**
 * Convert percentage (e.g. `15`, `12.5`) to basis points (`1500`, `1250`). One basis point equals
 * 0.01%.
 */
export function percentToBasisPoints(percent: number): number {
  if (!Number.isFinite(percent) || percent < 0) {
    throw new RangeError('Persentase biaya harus berupa angka 0 atau lebih.')
  }
  return Math.round(percent * 100)
}

/**
 * Convert basis points (e.g. `1500`, `1250`) to percentage (`15`, `12.5`).
 */
export function basisPointsToPercent(basisPoints: number): number {
  if (!Number.isFinite(basisPoints) || basisPoints < 0) {
    return 0
  }
  return Math.round(basisPoints) / 100
}

/**
 * Calculate a single fee amount using exact integer arithmetic per
 * `contracts/http/v1/schemas/catalog.yaml#/Fee`.
 *
 * For percentage fees: `(basePrice * basisPoints + 5000) / 10000` (half-up rounding).
 */
export function calculateFeeAmount(basePrice: MoneyAmount, fee: Fee): MoneyAmount {
  if (fee.type === 'fixed') {
    return Math.max(0, Math.round(fee.amount))
  }

  const safeBase = BigInt(Math.max(0, Math.round(basePrice)))
  const safeBps = BigInt(Math.max(0, Math.round(fee.basisPoints)))
  const calculated = (safeBase * safeBps + 5000n) / 10000n
  return Number(calculated)
}

export function formatPercentId(percent: number): string {
  return new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(percent)
}

export function formatFeeSummary(fee: Fee, currency = 'IDR'): string {
  if (fee.type === 'fixed') {
    return formatMoneyAmount(fee.amount, currency)
  }
  return `${formatPercentId(basisPointsToPercent(fee.basisPoints))}% dari harga dasar`
}

export function slugifyText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replaceAll(/[^a-z0-9\s-]/g, '')
    .trim()
    .replaceAll(/[\s_-]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
}

export function isValidSlug(value: string): boolean {
  return value.length > 0 && value.length <= MAX_SLUG_LENGTH && SLUG_PATTERN.test(value)
}

function parseClockMinutes(value: string, allow2400: boolean): number | null {
  const pattern = allow2400 ? END_TIME_PATTERN : START_TIME_PATTERN
  if (!pattern.test(value)) {
    return null
  }
  const [hourStr, minuteStr] = value.split(':')
  const hours = Number.parseInt(hourStr ?? '', 10)
  const minutes = Number.parseInt(minuteStr ?? '', 10)
  return hours * 60 + minutes
}

export interface ValidationIssue {
  readonly message: string
  readonly path: string
}

/**
 * Validate `Workspace.workingHours` against OpenAPI rules:
 *
 * - At least 1 period required (even when Intake is closed)
 * - Valid HH:MM start (00:00..23:59) and end (00:00..24:00)
 * - End strictly later than start
 * - No overlapping periods on the same dayOfWeek
 */
export function validateWorkingHours(periods: readonly WorkingPeriod[]): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (periods.length === 0) {
    issues.push({
      path: 'workingHours',
      message:
        'Tambahkan minimal satu jadwal jam kerja agar proyeksi estimasi pengerjaan tetap dapat dihitung.',
    })
    return issues
  }

  const byDay = new Map<
    DayOfWeek,
    { readonly end: number; readonly index: number; readonly start: number }[]
  >()

  periods.forEach((period, index) => {
    const start = parseClockMinutes(period.startTime, false)
    const end = parseClockMinutes(period.endTime, true)

    if (start === null) {
      issues.push({
        message: 'Jam mulai harus menggunakan format JJ:MM (00:00–23:59).',
        path: `workingHours.${index}.startTime`,
      })
    }
    if (end === null) {
      issues.push({
        message: 'Jam selesai harus menggunakan format JJ:MM (hingga 24:00).',
        path: `workingHours.${index}.endTime`,
      })
    }

    if (start !== null && end !== null) {
      if (end <= start) {
        issues.push({
          message: 'Jam selesai harus lebih lambat dari jam mulai.',
          path: `workingHours.${index}.endTime`,
        })
        return
      }

      const dayPeriods = byDay.get(period.dayOfWeek) ?? []
      dayPeriods.push({ end, index, start })
      byDay.set(period.dayOfWeek, dayPeriods)
    }
  })

  for (const [day, dayPeriods] of byDay) {
    const sorted = [...dayPeriods].sort((a, b) => a.start - b.start)
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1]
      const current = sorted[i]
      if (prev && current && current.start < prev.end) {
        issues.push({
          message: `Jadwal hari ${DAY_OF_WEEK_LABELS[day]} tidak boleh saling tumpang tindih.`,
          path: `workingHours.${current.index}.startTime`,
        })
      }
    }
  }

  return issues
}

/**
 * Validate `Workspace.calendarExceptions`: every exception must have valid timestamps and `endsAt >
 * startsAt`.
 */
export function validateCalendarExceptions(
  exceptions: readonly CalendarException[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = []

  exceptions.forEach((item, index) => {
    const startMs = Date.parse(item.startsAt)
    const endMs = Date.parse(item.endsAt)

    if (!item.startsAt || Number.isNaN(startMs)) {
      issues.push({
        message: 'Masukkan waktu mulai pengecualian yang valid.',
        path: `calendarExceptions.${index}.startsAt`,
      })
    }
    if (!item.endsAt || Number.isNaN(endMs)) {
      issues.push({
        message: 'Masukkan waktu selesai pengecualian yang valid.',
        path: `calendarExceptions.${index}.endsAt`,
      })
    }
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs <= startMs) {
      issues.push({
        message: 'Waktu selesai harus lebih lambat dari waktu mulai.',
        path: `calendarExceptions.${index}.endsAt`,
      })
    }
  })

  return issues
}

/**
 * Validate `ServicePolicy` fields (`includedRevisions >= 0`, optional `extraRevisionPrice >= 0`).
 */
export function validateServicePolicy(policy: ServicePolicy, prefix = 'policy'): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (!Number.isInteger(policy.includedRevisions) || policy.includedRevisions < 0) {
    issues.push({
      message: 'Jumlah revisi termasuk harus bilangan bulat 0 atau lebih.',
      path: `${prefix}.includedRevisions`,
    })
  }
  if (
    policy.extraRevisionPrice !== undefined &&
    (!Number.isInteger(policy.extraRevisionPrice) || policy.extraRevisionPrice < 0)
  ) {
    issues.push({
      message: 'Biaya revisi tambahan harus berupa angka 0 atau lebih.',
      path: `${prefix}.extraRevisionPrice`,
    })
  }
  return issues
}

/**
 * Validate `Service.addOns`: unique valid slug keys, non-empty labels, non-negative prices.
 */
export function validateAddOns(addOns: readonly AddOn[]): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const seenKeys = new Set<string>()

  addOns.forEach((item, index) => {
    if (!isValidSlug(item.key)) {
      issues.push({
        path: `addOns.${index}.key`,
        message:
          'Kunci add-on harus memakai huruf kecil, angka, dan tanda hubung (mis. latar-detail).',
      })
    } else if (seenKeys.has(item.key)) {
      issues.push({
        message: `Kunci add-on "${item.key}" sudah digunakan. Gunakan kunci yang unik.`,
        path: `addOns.${index}.key`,
      })
    } else {
      seenKeys.add(item.key)
    }

    if (item.label.trim().length === 0) {
      issues.push({
        message: 'Nama add-on wajib diisi.',
        path: `addOns.${index}.label`,
      })
    }

    if (!Number.isInteger(item.price) || item.price < 0) {
      issues.push({
        message: 'Harga add-on harus berupa angka 0 atau lebih.',
        path: `addOns.${index}.price`,
      })
    }
  })

  return issues
}

/**
 * Validate `Service.briefQuestions`:
 *
 * - Max 3 questions
 * - Unique valid slug keys
 * - Non-empty prompt
 * - `single_choice` must have at least 2 unique, non-empty options
 */
export function validateBriefQuestions(questions: readonly BriefQuestion[]): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (questions.length > MAX_BRIEF_QUESTIONS) {
    issues.push({
      message: `Maksimal ${MAX_BRIEF_QUESTIONS} pertanyaan khusus diperbolehkan per layanan.`,
      path: 'briefQuestions',
    })
  }

  const seenKeys = new Set<string>()
  questions.forEach((question, index) => {
    if (!isValidSlug(question.key)) {
      issues.push({
        path: `briefQuestions.${index}.key`,
        message:
          'Kunci pertanyaan harus memakai huruf kecil, angka, dan tanda hubung (mis. kanal-promosi).',
      })
    } else if (seenKeys.has(question.key)) {
      issues.push({
        message: `Kunci pertanyaan "${question.key}" duplikat. Gunakan kunci yang unik.`,
        path: `briefQuestions.${index}.key`,
      })
    } else {
      seenKeys.add(question.key)
    }

    if (question.prompt.trim().length === 0) {
      issues.push({
        message: 'Teks pertanyaan wajib diisi.',
        path: `briefQuestions.${index}.prompt`,
      })
    }

    if (question.type === 'single_choice') {
      const trimmedOptions = question.options.map(opt => opt.trim()).filter(opt => opt.length > 0)
      if (trimmedOptions.length < 2) {
        issues.push({
          message: 'Pertanyaan pilihan tunggal memerlukan minimal 2 opsi jawaban.',
          path: `briefQuestions.${index}.options`,
        })
      } else {
        const uniqueOptions = new Set(trimmedOptions)
        if (uniqueOptions.size !== trimmedOptions.length) {
          issues.push({
            message: 'Setiap opsi pada pertanyaan pilihan tunggal harus unik.',
            path: `briefQuestions.${index}.options`,
          })
        }
      }
    }
  })

  return issues
}

/**
 * Format an ISO timestamp into a local `YYYY-MM-DDTHH:MM` string for `<input
 * type="datetime-local">`.
 */
export function isoToDatetimeLocalValue(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Convert a `<input type="datetime-local">` value (`YYYY-MM-DDTHH:MM`) into an ISO 8601 UTC
 * timestamp.
 */
export function datetimeLocalToIso(localValue: string): string {
  if (!localValue.trim()) {
    return ''
  }
  const date = new Date(localValue)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  return date.toISOString()
}
