const DEFAULT_LOCALE = 'id-ID'
const JAKARTA_TIME_ZONE = 'Asia/Jakarta'
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

export type DateFormatStyle = 'short' | 'medium' | 'long'

export interface FormatDateOptions {
  style?: DateFormatStyle
  timeZone?: string
}

export interface FormatDateTimeOptions {
  includeSeconds?: boolean
  style?: DateFormatStyle
  timeZone?: string
}

function normalizeSpace(formatted: string): string {
  return formatted.replaceAll('\u00A0', ' ')
}

/**
 * Format jumlah rupiah bulat (sesuai kontrak PricingAmount IDR) ke format Indonesia. Contoh: 750000
 * -> "Rp 750.000"
 */
export function formatIdr(amount: number): string {
  if (!Number.isFinite(amount)) {
    return 'Rp 0'
  }

  const formatted = new Intl.NumberFormat(DEFAULT_LOCALE, {
    currency: 'IDR',
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
    style: 'currency',
  }).format(Math.round(amount))

  return normalizeSpace(formatted)
}

/**
 * Format nominal mata uang dengan default IDR (tanpa konversi kurs).
 */
export function formatCurrency(amount: number, currency = 'IDR'): string {
  const normalizedCurrency = currency.trim().toUpperCase() || 'IDR'
  if (normalizedCurrency === 'IDR') {
    return formatIdr(amount)
  }

  if (!Number.isFinite(amount)) {
    return `${normalizedCurrency} 0`
  }

  const formatted = new Intl.NumberFormat(DEFAULT_LOCALE, {
    currency: normalizedCurrency,
    style: 'currency',
  }).format(amount)

  return normalizeSpace(formatted)
}

function parseDateInput(input: Date | string): { date: Date; isDateOnly: boolean } {
  if (input instanceof Date) {
    return { date: input, isDateOnly: false }
  }

  const match = DATE_ONLY_PATTERN.exec(input.trim())
  if (match) {
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    // Noon UTC avoids date-boundary shifting when formatted in Asia/Jakarta (+07:00).
    return { date: new Date(Date.UTC(year, month - 1, day, 12, 0, 0)), isDateOnly: true }
  }

  return { date: new Date(input), isDateOnly: false }
}

function getDatePartsOptions(style: DateFormatStyle): Intl.DateTimeFormatOptions {
  if (style === 'short') {
    return { day: '2-digit', month: '2-digit', year: 'numeric' }
  }
  if (style === 'medium') {
    return { day: 'numeric', month: 'short', year: 'numeric' }
  }
  return { day: 'numeric', month: 'long', year: 'numeric' }
}

/**
 * Format tanggal ke Bahasa Indonesia (default: "23 Desember 2026"). Aman untuk string tanggal
 * kontrak `YYYY-MM-DD` maupun timestamp ISO 8601.
 */
export function formatDateId(input: Date | string, options: FormatDateOptions = {}): string {
  const { date, isDateOnly } = parseDateInput(input)
  if (Number.isNaN(date.getTime())) {
    return '-'
  }

  const formatPreset = options.style ?? 'long'
  const timeZone = isDateOnly ? 'UTC' : (options.timeZone ?? JAKARTA_TIME_ZONE)

  return new Intl.DateTimeFormat(DEFAULT_LOCALE, {
    ...getDatePartsOptions(formatPreset),
    timeZone,
  }).format(date)
}

/**
 * Format tanggal dan jam ke Bahasa Indonesia dengan zona waktu WIB (Asia/Jakarta). Contoh: "23
 * Desember 2026, 17.08 WIB"
 */
export function formatDateTimeWib(
  input: Date | string,
  options: FormatDateTimeOptions = {},
): string {
  const { date } = parseDateInput(input)
  if (Number.isNaN(date.getTime())) {
    return '-'
  }

  const formatPreset = options.style ?? 'long'
  const timeZone = options.timeZone ?? JAKARTA_TIME_ZONE
  const datePart = formatDateId(date, { style: formatPreset, timeZone })
  const timePart = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
    hour: '2-digit',
    hour12: false,
    minute: '2-digit',
    ...(options.includeSeconds ? { second: '2-digit' as const } : {}),
    timeZone,
  }).format(date)

  const zoneSuffix = timeZone === JAKARTA_TIME_ZONE ? 'WIB' : timeZone
  return `${datePart}, ${timePart} ${zoneSuffix}`
}

/**
 * Format rentang tanggal dalam Bahasa Indonesia. Contoh: "24–30 Desember 2026" atau "28 Desember
 * 2026 – 4 Januari 2027"
 */
export function formatDateRangeId(
  start: Date | string,
  end: Date | string,
  style: DateFormatStyle = 'medium',
): string {
  const startFormatted = formatDateId(start, { style })
  const endFormatted = formatDateId(end, { style })

  if (startFormatted === '-' || endFormatted === '-') {
    return '-'
  }

  if (startFormatted === endFormatted) {
    return startFormatted
  }

  return `${startFormatted} – ${endFormatted}`
}

/**
 * Format ukuran berkas dalam satuan B/KB/MB menggunakan pemisah desimal Indonesia.
 */
export function formatFileSizeId(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B'
  }

  if (bytes < 1000) {
    return `${Math.round(bytes)} B`
  }

  if (bytes < 1_000_000) {
    const kb = bytes / 1000
    const formatted = new Intl.NumberFormat(DEFAULT_LOCALE, {
      maximumFractionDigits: kb >= 100 ? 0 : 1,
    }).format(kb)
    return `${formatted} KB`
  }

  const mb = bytes / 1_000_000
  const formatted = new Intl.NumberFormat(DEFAULT_LOCALE, {
    maximumFractionDigits: 1,
  }).format(mb)
  return `${formatted} MB`
}
