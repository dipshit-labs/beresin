import type { Problem, ProblemFieldError } from './types'

export type ErrorDisplayContext = 'auth' | 'workspace' | 'service' | 'upload' | 'public' | 'general'

export interface ApiErrorOptions {
  readonly code: string
  readonly detail?: string
  readonly errors?: readonly ProblemFieldError[]
  readonly isNetworkError?: boolean
  readonly problem?: Problem
  readonly retryAfterSeconds?: number
  readonly status: number
  readonly title: string
}

/**
 * Normalized API error wrapping RFC 9457 `application/problem+json` payloads or transport-level
 * failures without leaking raw internal traces to UI.
 */
export class ApiError extends Error {
  readonly code: string
  readonly detail?: string
  readonly errors: readonly ProblemFieldError[]
  readonly isNetworkError: boolean
  readonly problem?: Problem
  readonly retryAfterSeconds?: number
  readonly status: number
  readonly title: string

  constructor(options: ApiErrorOptions) {
    super(options.detail ?? options.title)
    this.name = 'ApiError'
    this.status = options.status
    this.code = options.code
    this.title = options.title
    this.detail = options.detail
    this.errors = options.errors ?? []
    this.retryAfterSeconds = options.retryAfterSeconds
    this.problem = options.problem
    this.isNetworkError = options.isNetworkError ?? false
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseFieldErrors(value: unknown): ProblemFieldError[] {
  if (!Array.isArray(value)) {
    return []
  }

  const parsed: ProblemFieldError[] = []
  for (const item of value) {
    if (
      isRecord(item) &&
      typeof item.pointer === 'string' &&
      typeof item.message === 'string' &&
      item.pointer.length > 0 &&
      item.message.length > 0
    ) {
      parsed.push({ message: item.message, pointer: item.pointer })
    }
  }
  return parsed
}

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined
  }
  const seconds = Number.parseInt(headerValue.trim(), 10)
  if (Number.isFinite(seconds) && seconds > 0) {
    return seconds
  }
  return undefined
}

export function parseProblemPayload(payload: unknown, fallbackStatus: number): Problem | undefined {
  if (!isRecord(payload)) {
    return undefined
  }

  const code = typeof payload.code === 'string' && payload.code.length > 0 ? payload.code : null
  const title = typeof payload.title === 'string' && payload.title.length > 0 ? payload.title : null
  const type =
    typeof payload.type === 'string' && payload.type.length > 0 ? payload.type : 'about:blank'
  const status =
    typeof payload.status === 'number' && payload.status >= 400 && payload.status <= 599
      ? payload.status
      : fallbackStatus

  if (!code || !title) {
    return undefined
  }

  const detail =
    typeof payload.detail === 'string' && payload.detail.length > 0 ? payload.detail : undefined
  const errors = parseFieldErrors(payload.errors)

  return {
    code,
    ...(detail ? { detail } : {}),
    ...(errors.length > 0 ? { errors } : {}),
    type,
    status,
    title,
  }
}

export async function parseProblemResponse(response: Response): Promise<ApiError> {
  const retryAfterSeconds = parseRetryAfter(response.headers.get('retry-after'))
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''

  let rawPayload: unknown
  if (contentType.includes('json')) {
    try {
      rawPayload = await response.json()
    } catch {
      rawPayload = undefined
    }
  }

  const problem = parseProblemPayload(rawPayload, response.status)
  if (problem) {
    return new ApiError({
      code: problem.code,
      detail: problem.detail,
      errors: problem.errors,
      problem,
      retryAfterSeconds,
      status: problem.status,
      title: problem.title,
    })
  }

  return new ApiError({
    code: defaultCodeForStatus(response.status),
    retryAfterSeconds,
    status: response.status,
    title: response.statusText || 'Permintaan tidak dapat diproses',
  })
}

function defaultCodeForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'bad_request'
    case 401:
      return 'unauthorized'
    case 403:
      return 'forbidden'
    case 404:
      return 'not_found'
    case 409:
      return 'conflict'
    case 422:
      return 'validation_failed'
    case 429:
      return 'rate_limited'
    case 503:
      return 'service_unavailable'
    default:
      return 'unexpected_error'
  }
}

/**
 * Convert JSON Pointer paths from RFC 9457 `Problem.errors[].pointer` into flat dot keys. Example:
 * `"/workingHours/0/endTime"` -> `"workingHours.0.endTime"`.
 */
export function normalizeJsonPointer(pointer: string): string {
  const trimmed = pointer.trim()
  if (!trimmed || trimmed === '/') {
    return ''
  }
  const withoutLeadingSlash = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed
  return withoutLeadingSlash
    .split('/')
    .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
    .join('.')
}

export function mapProblemFieldErrors(
  errors: readonly ProblemFieldError[],
): Record<string, string> {
  const mapped: Record<string, string> = {}
  for (const item of errors) {
    const key = normalizeJsonPointer(item.pointer)
    if (key && !(key in mapped)) {
      mapped[key] = item.message
    }
  }
  return mapped
}

const KNOWN_CODE_MESSAGES: Readonly<Record<string, string>> = {
  rate_limited: 'Terlalu banyak percobaan dalam waktu singkat. Tunggu sebentar lalu coba lagi.',
  slug_conflict: 'Slug layanan sudah digunakan di ruang kerja ini. Pilih slug lain yang unik.',
  upload_too_large: 'Ukuran berkas melebihi batas maksimal 10 MB. Kompres gambar lalu unggah lagi.',
  invalid_credentials:
    'Email atau kata sandi tidak cocok. Periksa kembali kredensial Anda lalu coba masuk lagi.',
  service_archived:
    'Layanan yang sudah diarsipkan tidak dapat diubah. Buat layanan baru jika ingin menawarkan paket serupa.',
  service_slug_conflict:
    'Slug layanan sudah digunakan di ruang kerja ini. Pilih slug lain yang unik.',
  storage_unavailable:
    'Layanan penyimpanan berkas sedang tidak tersedia. Coba unggah kembali beberapa saat lagi.',
  upload_incomplete:
    'Unggahan berkas belum selesai diverifikasi. Coba unggah ulang berkas contoh karya.',
  upload_invalid_media_type:
    'Format berkas tidak didukung. Unggah gambar berformat PNG, JPG, atau WebP maksimal 10 MB.',
  upstream_unavailable:
    'Server Beresin sedang tidak dapat dijangkau. Periksa koneksi Anda lalu coba lagi.',
}

export interface NormalizedProblemMessage {
  readonly code: string
  readonly fieldErrors: Record<string, string>
  readonly message: string
  readonly title: string
}

function normalizeHttpStatusError(
  error: ApiError,
  context: ErrorDisplayContext,
  fieldErrors: Record<string, string>,
): NormalizedProblemMessage {
  const codeSpecific = KNOWN_CODE_MESSAGES[error.code]
  if (codeSpecific) {
    return {
      code: error.code,
      fieldErrors,
      message: codeSpecific,
      title: titleForStatus(error.status, context),
    }
  }

  if (error.status === 404) {
    return {
      code: error.code,
      fieldErrors,
      title: 'Data tidak ditemukan',
      message:
        context === 'public'
          ? 'Halaman layanan yang dicari tidak tersedia atau sudah diarsipkan.'
          : 'Data yang diminta tidak ditemukan di ruang kerja ini.',
    }
  }

  if (error.status === 409) {
    return {
      code: error.code,
      fieldErrors,
      title: 'Konflik data',
      message:
        context === 'service'
          ? 'Perubahan bertentangan dengan status layanan saat ini. Pastikan slug unik dan layanan belum diarsipkan.'
          : 'Perubahan bertentangan dengan status data terbaru. Muat ulang halaman lalu coba lagi.',
    }
  }

  if (error.status === 400 || error.status === 422) {
    const firstFieldError = error.errors[0]?.message
    return {
      code: error.code,
      fieldErrors,
      title: 'Periksa kembali isian Anda',
      message:
        firstFieldError ??
        'Beberapa isian belum memenuhi aturan. Periksa kolom yang ditandai lalu simpan kembali.',
    }
  }

  return {
    code: error.code,
    fieldErrors,
    title: 'Terjadi kendala',
    message:
      'Terjadi kendala di server saat memproses permintaan. Coba kembali beberapa saat lagi.',
  }
}

export function normalizeApiError(
  error: unknown,
  context: ErrorDisplayContext = 'general',
): NormalizedProblemMessage {
  if (!isApiError(error)) {
    return {
      code: 'unexpected_error',
      fieldErrors: {},
      message: 'Permintaan tidak dapat diselesaikan saat ini. Periksa koneksi Anda lalu coba lagi.',
      title: 'Terjadi kendala',
    }
  }

  const fieldErrors = mapProblemFieldErrors(error.errors)

  if (error.isNetworkError || error.status === 503) {
    return {
      code: error.code,
      fieldErrors,
      title: 'Koneksi ke server terganggu',
      message:
        context === 'upload'
          ? 'Layanan unggah sedang tidak dapat dijangkau. Periksa koneksi Anda lalu coba unggah lagi.'
          : 'Server Beresin sedang tidak dapat dijangkau. Periksa koneksi Anda lalu coba lagi.',
    }
  }

  if (error.status === 401) {
    const message =
      context === 'auth'
        ? 'Email atau kata sandi tidak cocok. Periksa kembali kredensial Anda lalu coba masuk lagi.'
        : 'Sesi desainer Anda tidak aktif atau telah berakhir. Masuk kembali untuk melanjutkan.'
    return {
      code: error.code,
      fieldErrors,
      message,
      title: context === 'auth' ? 'Gagal masuk' : 'Sesi berakhir',
    }
  }

  if (error.status === 429) {
    const waitText = error.retryAfterSeconds
      ? `Tunggu ${error.retryAfterSeconds} detik sebelum mencoba lagi.`
      : 'Tunggu beberapa saat sebelum mencoba lagi.'
    return {
      code: error.code,
      fieldErrors,
      message: `Terlalu banyak percobaan dalam waktu singkat. ${waitText}`,
      title: 'Batas percobaan tercapai',
    }
  }

  return normalizeHttpStatusError(error, context, fieldErrors)
}

function titleForStatus(status: number, context: ErrorDisplayContext): string {
  if (status === 409) {
    return 'Konflik data'
  }
  if (status === 422 || status === 400) {
    return context === 'upload' ? 'Berkas tidak memenuhi syarat' : 'Periksa kembali isian Anda'
  }
  return 'Permintaan gagal diproses'
}
