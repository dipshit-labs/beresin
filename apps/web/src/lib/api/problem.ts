import type { Problem, ProblemCapacity, ProblemFieldError } from './types'

export type ErrorDisplayContext =
  | 'analysis'
  | 'auth'
  | 'brief'
  | 'change_offer'
  | 'clarification'
  | 'demo'
  | 'draft'
  | 'final_delivery'
  | 'general'
  | 'guest_portal'
  | 'guest_verify'
  | 'inbox'
  | 'project'
  | 'proposal'
  | 'public'
  | 'review'
  | 'service'
  | 'upload'
  | 'workspace'

export interface ApiErrorOptions {
  readonly capacity?: ProblemCapacity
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
  readonly capacity?: ProblemCapacity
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
    this.capacity = options.capacity ?? options.problem?.capacity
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

function parseProblemCapacity(value: unknown): ProblemCapacity | undefined {
  if (!isRecord(value)) {
    return undefined
  }

  const { overlappingHolds, overlappingProjects, softLimit } = value
  if (
    typeof overlappingProjects === 'number' &&
    Number.isInteger(overlappingProjects) &&
    overlappingProjects >= 0 &&
    typeof overlappingHolds === 'number' &&
    Number.isInteger(overlappingHolds) &&
    overlappingHolds >= 0 &&
    typeof softLimit === 'number' &&
    Number.isInteger(softLimit) &&
    softLimit >= 1
  ) {
    return { overlappingHolds, overlappingProjects, softLimit }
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
  const capacity = parseProblemCapacity(payload.capacity)

  return {
    code,
    ...(capacity ? { capacity } : {}),
    ...(detail ? { detail } : {}),
    ...(errors.length > 0 ? { errors } : {}),
    type,
    status,
    title,
  }
}

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

export async function parseProblemResponse(response: Response): Promise<ApiError> {
  const retryAfterSeconds = parseRetryAfter(response.headers.get('retry-after'))
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''

  let rawPayload: unknown
  if (contentType.includes('json')) {
    try {
      rawPayload = await response.json()
    } catch (error) {
      if (isAbortError(error)) {
        throw error
      }
      rawPayload = undefined
    }
  }

  const problem = parseProblemPayload(rawPayload, response.status)
  if (problem) {
    return new ApiError({
      capacity: problem.capacity,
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
    case 410:
      return 'gone'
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
  project_not_active: 'Tindakan ini hanya dapat dilakukan pada proyek yang masih aktif.',
  rate_limited: 'Terlalu banyak percobaan dalam waktu singkat. Tunggu sebentar lalu coba lagi.',
  slug_conflict: 'Slug layanan sudah digunakan di ruang kerja ini. Pilih slug lain yang unik.',
  upload_too_large: 'Ukuran berkas melebihi batas maksimal 10 MB. Kompres berkas lalu unggah lagi.',
  analysis_already_active:
    'Analisis sedang berjalan atau masih menunggu jawaban klarifikasi klien. Tunggu selesai atau lewati klarifikasi sebelum menjalankan analisis ulang.',
  brief_upload_claim_expired:
    'Reservasi unggahan referensi telah kedaluwarsa. Unggah ulang berkas referensi lalu kirim kembali brief Anda.',
  brief_upload_claim_invalid:
    'Lampiran referensi tidak valid atau belum selesai diunggah. Periksa daftar berkas lalu coba kirim lagi.',
  capacity_confirmation_required:
    'Jadwal yang ditawarkan melewati batas kapasitas lunak ruang kerja. Tinjau ringkasan beban aktif lalu centang konfirmasi sebelum mengirim Proposal.',
  change_offer_already_pending:
    'Sudah ada Penawaran Perubahan yang masih menunggu keputusan klien. Hanya satu Penawaran Perubahan yang dapat aktif pada satu waktu.',
  change_offer_not_pending:
    'Penawaran Perubahan ini sudah diputuskan sebelumnya. Muat ulang halaman untuk melihat ketentuan terbaru.',
  change_offer_pending:
    'Sudah ada Penawaran Perubahan yang masih menunggu keputusan klien. Hanya satu Penawaran Perubahan yang dapat aktif pada satu waktu.',
  clarification_not_pending:
    'Klarifikasi ini sudah dijawab atau dilewati oleh desainer. Muat ulang halaman untuk melihat status terbaru.',
  commission_not_open:
    'Komisi ini tidak lagi terbuka untuk tindakan tersebut. Muat ulang halaman untuk melihat status terbaru.',
  demo_reset_in_progress:
    'Lingkungan demo sedang direset otomatis. Tunggu beberapa saat lalu muat ulang halaman.',
  demo_unavailable:
    'Lingkungan demo sedang tidak tersedia sementara waktu. Coba lagi beberapa saat lagi.',
  draft_currency_mismatch:
    'Mata uang Draf berbeda dengan mata uang ruang kerja aktif. Sesuaikan mata uang Draf dan masukkan nominal dalam mata uang aktif lalu simpan kembali.',
  final_delivery_not_current:
    'Penyerahan akhir yang dipilih tidak lagi berlaku. Muat ulang halaman untuk meninjau berkas final terbaru.',
  final_delivery_pending:
    'Proyek sudah memiliki penyerahan akhir yang menunggu persetujuan klien sehingga status harus tetap Dalam peninjauan dan penyerahan akhir baru belum dapat dikirim.',
  final_delivery_stale:
    'Penyerahan akhir yang dipilih sudah digantikan oleh unggahan terbaru. Muat ulang halaman untuk meninjau berkas final terbaru.',
  intake_closed:
    'Penerimaan brief untuk layanan ini baru saja ditutup oleh desainer. Anda belum dapat mengirim permintaan baru saat ini.',
  invalid_credentials:
    'Email atau kata sandi tidak cocok. Periksa kembali kredensial Anda lalu coba masuk lagi.',
  invalid_project_status:
    'Status Selesai hanya dapat ditetapkan setelah klien menerima penyerahan akhir secara eksplisit.',
  invalid_verification_token:
    'Tautan verifikasi tidak valid, sudah pernah digunakan, atau telah kedaluwarsa. Minta tautan verifikasi baru untuk mengakses portal komisi.',
  project_completed:
    'Proyek ini telah selesai dan bersifat arsip sehingga tidak dapat diubah lagi.',
  proposal_expired:
    'Masa berlaku versi proposal ini sudah habis. Hubungi desainer untuk mendapatkan versi proposal terbaru.',
  proposal_version_not_valid:
    'Versi proposal ini tidak lagi berlaku (sudah digantikan, ditolak, atau kedaluwarsa). Muat ulang halaman untuk melihat penawaran terbaru.',
  recommendation_currency_mismatch:
    'Kandidat rekomendasi menggunakan mata uang yang berbeda dari ruang kerja aktif. Jalankan analisis ulang atau sunting Draf secara manual.',
  recommendation_not_applicable:
    'Kandidat rekomendasi ini sudah tidak berlaku untuk diterapkan ke revisi Draf saat ini. Muat ulang halaman untuk memeriksa status terbaru.',
  review_already_pending:
    'Versi karya ini sudah memiliki permintaan tinjauan formal yang masih menunggu keputusan klien.',
  review_not_pending:
    'Tinjauan formal ini sudah diputuskan sebelumnya. Muat ulang halaman untuk melihat status terbaru.',
  service_archived:
    'Layanan yang sudah diarsipkan tidak dapat diubah. Buat layanan baru jika ingin menawarkan paket serupa.',
  service_intake_closed:
    'Penerimaan brief untuk layanan ini sedang ditutup oleh desainer. Coba lagi saat penerimaan dibuka kembali.',
  service_slug_conflict:
    'Slug layanan sudah digunakan di ruang kerja ini. Pilih slug lain yang unik.',
  stale_draft:
    'Revisi Draf sudah diperbarui di tempat lain. Muat ulang komisi untuk meninjau perubahan terbaru sebelum menyimpan atau mengirim Proposal.',
  storage_unavailable:
    'Layanan penyimpanan berkas sedang tidak tersedia. Coba unggah kembali beberapa saat lagi.',
  token_expired:
    'Tautan verifikasi ini telah kedaluwarsa (berlaku 15 menit). Minta tautan verifikasi baru untuk melanjutkan.',
  token_used:
    'Tautan verifikasi ini hanya dapat digunakan satu kali dan sudah dipakai. Minta tautan verifikasi baru jika sesi Anda belum aktif.',
  upload_incomplete:
    'Unggahan berkas belum selesai diverifikasi. Coba unggah ulang berkas lalu kirim kembali.',
  upload_invalid_media_type:
    'Format berkas tidak didukung. Gunakan format yang diperbolehkan maksimal 10 MB.',
  upstream_unavailable:
    'Server Beresin sedang tidak dapat dijangkau. Periksa koneksi Anda lalu coba lagi.',
  workspace_intake_closed:
    'Desainer sedang menutup penerimaan brief di seluruh ruang kerjanya. Coba lagi saat penerimaan dibuka kembali.',
}

export interface NormalizedProblemMessage {
  readonly code: string
  readonly fieldErrors: Record<string, string>
  readonly message: string
  readonly title: string
}

const NOT_FOUND_MESSAGES: Partial<Readonly<Record<ErrorDisplayContext, string>>> = {
  analysis: 'Riwayat analisis untuk komisi ini tidak ditemukan.',
  brief: 'Halaman layanan yang dicari tidak tersedia atau sudah diarsipkan.',
  change_offer: 'Penawaran Perubahan yang diminta tidak ditemukan pada proyek ini.',
  demo: 'Lingkungan demo tidak ditemukan atau sedang tidak aktif.',
  draft: 'Komisi atau draf yang diminta tidak ditemukan di ruang kerja ini.',
  final_delivery: 'Data penyerahan akhir tidak ditemukan pada proyek ini.',
  guest_portal: 'Portal komisi yang diminta tidak ditemukan.',
  inbox: 'Komisi yang diminta tidak ditemukan di kotak masuk ruang kerja ini.',
  project: 'Proyek yang diminta tidak ditemukan di ruang kerja ini.',
  public: 'Halaman layanan yang dicari tidak tersedia atau sudah diarsipkan.',
  review: 'Permintaan tinjauan formal yang diminta tidak ditemukan.',
}

const CONFLICT_MESSAGES: Partial<Readonly<Record<ErrorDisplayContext, string>>> = {
  analysis:
    'Analisis ulang belum dapat dimulai karena komisi tidak terbuka atau analisis masih aktif/menunggu klarifikasi.',
  brief:
    'Penerimaan brief baru saja ditutup oleh desainer. Anda belum dapat mengirim permintaan baru saat ini.',
  change_offer:
    'Penawaran Perubahan tidak dapat diproses karena sudah ada penawaran aktif lain atau statusnya telah berubah. Muat ulang halaman lalu coba lagi.',
  clarification:
    'Klarifikasi ini sudah dijawab atau dilewati. Muat ulang halaman untuk melihat status terbaru.',
  draft:
    'Revisi Draf atau status komisi telah berubah. Muat ulang halaman sebelum menyimpan kembali.',
  final_delivery:
    'Penyerahan akhir tidak dapat diproses karena status proyek telah berubah atau data penyerahan tidak lagi sesuai. Muat ulang halaman.',
  inbox:
    'Status komisi telah berubah di tempat lain. Muat ulang halaman untuk melihat kondisi terbaru.',
  project:
    'Status proyek tidak dapat diubah saat ini. Muat ulang halaman untuk melihat kondisi terbaru.',
  proposal:
    'Versi proposal ini tidak lagi berlaku. Muat ulang halaman untuk melihat penawaran terbaru.',
  review:
    'Tinjauan formal tidak dapat diproses karena status tinjauan atau proyek telah berubah. Muat ulang halaman.',
  service:
    'Perubahan bertentangan dengan status layanan saat ini. Pastikan slug unik dan layanan belum diarsipkan.',
}

const UNAUTHORIZED_GUEST_CONTEXTS = new Set<ErrorDisplayContext>([
  'clarification',
  'guest_portal',
  'proposal',
])

function normalizeUnauthorizedError(
  error: ApiError,
  context: ErrorDisplayContext,
  fieldErrors: Record<string, string>,
): NormalizedProblemMessage {
  if (context === 'guest_verify') {
    return {
      code: error.code,
      fieldErrors,
      title: 'Verifikasi tautan gagal',
      message:
        KNOWN_CODE_MESSAGES[error.code] ??
        'Tautan verifikasi tidak valid, sudah digunakan, atau telah kedaluwarsa. Minta tautan verifikasi baru untuk melanjutkan.',
    }
  }
  if (UNAUTHORIZED_GUEST_CONTEXTS.has(context)) {
    return {
      code: error.code,
      fieldErrors,
      title: 'Verifikasi akses diperlukan',
      message:
        'Sesi tamu Anda tidak aktif atau telah berakhir. Verifikasi ulang melalui tautan email untuk membuka portal komisi ini.',
    }
  }
  return {
    code: error.code,
    fieldErrors,
    title: context === 'auth' ? 'Gagal masuk' : 'Sesi berakhir',
    message:
      context === 'auth'
        ? 'Email atau kata sandi tidak cocok. Periksa kembali kredensial Anda lalu coba masuk lagi.'
        : 'Sesi desainer Anda tidak aktif atau telah berakhir. Masuk kembali untuk melanjutkan.',
  }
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

  if (error.status === 403) {
    return {
      code: error.code,
      fieldErrors,
      title: 'Akses tidak diizinkan',
      message: UNAUTHORIZED_GUEST_CONTEXTS.has(context)
        ? 'Sesi verifikasi Anda tidak berlaku untuk komisi ini. Minta tautan verifikasi baru untuk mengakses portal komisi.'
        : 'Anda tidak memiliki izin untuk melakukan tindakan ini.',
    }
  }

  if (error.status === 404) {
    return {
      code: error.code,
      fieldErrors,
      title: 'Data tidak ditemukan',
      message:
        NOT_FOUND_MESSAGES[context] ?? 'Data yang diminta tidak ditemukan di ruang kerja ini.',
    }
  }

  if (error.status === 410) {
    return {
      code: error.code,
      fieldErrors,
      title: 'Tautan tidak lagi berlaku',
      message:
        context === 'guest_verify'
          ? 'Tautan verifikasi ini sudah kedaluwarsa atau telah digunakan. Minta tautan verifikasi baru untuk melanjutkan.'
          : 'Sumber daya yang diminta sudah tidak berlaku lagi.',
    }
  }

  if (error.status === 409) {
    return {
      code: error.code,
      fieldErrors,
      title: 'Konflik data',
      message:
        CONFLICT_MESSAGES[context] ??
        'Perubahan bertentangan dengan status data terbaru. Muat ulang halaman lalu coba lagi.',
    }
  }

  if (error.status === 400 || error.status === 422) {
    return {
      code: error.code,
      fieldErrors,
      title: 'Periksa kembali isian Anda',
      message:
        error.errors[0]?.message ??
        'Beberapa isian belum memenuhi aturan. Periksa kolom yang ditandai lalu coba kembali.',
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

function normalizeServiceUnavailableError(
  error: ApiError,
  context: ErrorDisplayContext,
  fieldErrors: Record<string, string>,
): NormalizedProblemMessage {
  const messages: Partial<Readonly<Record<ErrorDisplayContext, string>>> = {
    demo: 'Lingkungan demo sedang tidak dapat dijangkau sementara waktu. Coba lagi beberapa saat lagi.',
    upload:
      'Layanan unggah sedang tidak dapat dijangkau. Periksa koneksi Anda lalu coba unggah lagi.',
  }
  return {
    code: error.code,
    fieldErrors,
    title: 'Koneksi ke server terganggu',
    message:
      messages[context] ??
      'Server Beresin sedang tidak dapat dijangkau. Periksa koneksi Anda lalu coba lagi.',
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
    return normalizeServiceUnavailableError(error, context, fieldErrors)
  }

  if (error.status === 401) {
    return normalizeUnauthorizedError(error, context, fieldErrors)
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
    if (context === 'brief') {
      return 'Penerimaan sedang ditutup'
    }
    if (context === 'proposal') {
      return 'Proposal tidak lagi berlaku'
    }
    return 'Konflik data'
  }
  if (status === 410) {
    return 'Tautan tidak lagi berlaku'
  }
  if (status === 422 || status === 400) {
    return context === 'upload' ? 'Berkas tidak memenuhi syarat' : 'Periksa kembali isian Anda'
  }
  return 'Permintaan gagal diproses'
}
