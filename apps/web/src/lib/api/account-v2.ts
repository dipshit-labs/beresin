import { ApiError, isApiError, mapProblemFieldErrors, parseProblemResponse } from './problem'

export interface AccountSessionV2 {
  readonly accountId: string
  readonly emailVerified: boolean
  readonly workspaceId?: string
}

export interface ReturnDestinationV2 {
  readonly fallbackApplied: boolean
  readonly path: string
}

export interface AccountAuthResultV2 {
  readonly returnTo: ReturnDestinationV2
  readonly session: AccountSessionV2
  readonly sessionExpiresAt: string
}

export interface PasswordSignInInputV2 {
  readonly email: string
  readonly password: string
  readonly returnTo?: string
}

export interface PasswordRegistrationInputV2 {
  readonly email: string
  readonly password: string
  readonly returnTo?: string
}

export interface EmailVerificationResendInputV2 {
  readonly returnTo?: string
}

export interface EmailVerificationResendReceiptV2 {
  readonly expiresAt: string
  readonly purpose: 'email_verification'
}

export interface EmailVerificationConfirmInputV2 {
  readonly returnTo?: string
  readonly token: string
}

export interface EmailVerificationConfirmResultV2 {
  readonly returnTo: ReturnDestinationV2
  readonly sessionActive: boolean
  readonly verified: boolean
}

export interface PasswordResetRequestInputV2 {
  readonly email: string
  readonly returnTo?: string
}

export interface PasswordResetRequestReceiptV2 {
  readonly accepted: boolean
}

export interface PasswordResetConfirmInputV2 {
  readonly newPassword: string
  readonly returnTo?: string
  readonly token: string
}

export interface PasswordResetConfirmResultV2 {
  readonly passwordReset: boolean
  readonly returnTo: ReturnDestinationV2
  readonly sessionsRevoked: boolean
  readonly signInRequired: boolean
}

export interface AccountV2Transport {
  readonly confirmEmailVerification: (
    input: EmailVerificationConfirmInputV2,
  ) => Promise<EmailVerificationConfirmResultV2>
  readonly confirmPasswordReset: (
    input: PasswordResetConfirmInputV2,
  ) => Promise<PasswordResetConfirmResultV2>
  readonly getSession: (signal?: AbortSignal) => Promise<AccountSessionV2>
  readonly registerPasswordAccount: (
    input: PasswordRegistrationInputV2,
  ) => Promise<AccountAuthResultV2>
  readonly requestPasswordReset: (
    input: PasswordResetRequestInputV2,
  ) => Promise<PasswordResetRequestReceiptV2>
  readonly resendEmailVerification: (
    input?: EmailVerificationResendInputV2,
  ) => Promise<EmailVerificationResendReceiptV2>
  readonly resolveReturnDestination: (returnTo: string) => Promise<ReturnDestinationV2>
  readonly signInWithPassword: (input: PasswordSignInInputV2) => Promise<AccountAuthResultV2>
  readonly signOut: () => Promise<void>
}

export interface AccountV2TransportOptions {
  readonly baseUrl?: string
  readonly fetchImpl?: typeof fetch
}

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

function createNetworkError(): ApiError {
  return new ApiError({
    code: 'network_error',
    detail: 'Gagal terhubung ke server Beresin.',
    isNetworkError: true,
    status: 503,
    title: 'Network Error',
  })
}

export function createAccountV2Transport(
  options: AccountV2TransportOptions = {},
): AccountV2Transport {
  const baseUrl = (options.baseUrl ?? '/api/v2').replace(/\/+$/, '')
  const fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis)

  async function requestJson<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }

    let response: Response
    try {
      response = await fetchFn(`${baseUrl}${path}`, {
        body: body !== undefined ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        credentials: 'include',
        headers,
        method,
        ...(signal ? { signal } : {}),
      })
    } catch (error) {
      if (isAbortError(error)) {
        throw error
      }
      throw createNetworkError()
    }

    if (!response.ok) {
      throw await parseProblemResponse(response)
    }

    if (response.status === 204) {
      return undefined as T
    }

    return (await response.json()) as T
  }

  return {
    getSession(signal?: AbortSignal): Promise<AccountSessionV2> {
      return requestJson<AccountSessionV2>('GET', '/session', undefined, signal)
    },

    signOut(): Promise<void> {
      return requestJson<void>('DELETE', '/session')
    },

    signInWithPassword(input: PasswordSignInInputV2): Promise<AccountAuthResultV2> {
      const payload: Record<string, string> = {
        email: input.email,
        password: input.password,
      }
      if (input.returnTo) {
        payload.returnTo = input.returnTo
      }
      return requestJson<AccountAuthResultV2>('POST', '/session/password', payload)
    },

    registerPasswordAccount(input: PasswordRegistrationInputV2): Promise<AccountAuthResultV2> {
      const payload: Record<string, string> = {
        email: input.email,
        password: input.password,
      }
      if (input.returnTo) {
        payload.returnTo = input.returnTo
      }
      return requestJson<AccountAuthResultV2>('POST', '/accounts', payload)
    },

    resendEmailVerification(
      input?: EmailVerificationResendInputV2,
    ): Promise<EmailVerificationResendReceiptV2> {
      const payload: Record<string, string> = {}
      if (input?.returnTo) {
        payload.returnTo = input.returnTo
      }
      return requestJson<EmailVerificationResendReceiptV2>(
        'POST',
        '/auth/email-verification/resend',
        payload,
      )
    },

    confirmEmailVerification(
      input: EmailVerificationConfirmInputV2,
    ): Promise<EmailVerificationConfirmResultV2> {
      const payload: Record<string, string> = {
        token: input.token,
      }
      if (input.returnTo) {
        payload.returnTo = input.returnTo
      }
      return requestJson<EmailVerificationConfirmResultV2>(
        'POST',
        '/auth/email-verification/confirm',
        payload,
      )
    },

    requestPasswordReset(
      input: PasswordResetRequestInputV2,
    ): Promise<PasswordResetRequestReceiptV2> {
      const payload: Record<string, string> = {
        email: input.email,
      }
      if (input.returnTo) {
        payload.returnTo = input.returnTo
      }
      return requestJson<PasswordResetRequestReceiptV2>(
        'POST',
        '/auth/password-reset/request',
        payload,
      )
    },

    confirmPasswordReset(
      input: PasswordResetConfirmInputV2,
    ): Promise<PasswordResetConfirmResultV2> {
      const payload: Record<string, string> = {
        newPassword: input.newPassword,
        token: input.token,
      }
      if (input.returnTo) {
        payload.returnTo = input.returnTo
      }
      return requestJson<PasswordResetConfirmResultV2>(
        'POST',
        '/auth/password-reset/confirm',
        payload,
      )
    },

    resolveReturnDestination(returnTo: string): Promise<ReturnDestinationV2> {
      return requestJson<ReturnDestinationV2>('POST', '/session/return-destination', { returnTo })
    },
  }
}

let cachedDefaultClient: AccountV2Transport | null = null

export function getAccountV2Client(): AccountV2Transport {
  cachedDefaultClient ??= createAccountV2Transport()
  return cachedDefaultClient
}

export type AccountV2ErrorContext =
  | 'password_reset_confirm'
  | 'password_reset_request'
  | 'registration'
  | 'session'
  | 'sign_in'
  | 'sign_out'
  | 'verify_confirm'
  | 'verify_resend'

export interface NormalizedAccountError {
  readonly code: string
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly message: string
  readonly retryAfterSeconds?: number
  readonly status: number
  readonly title: string
}

const V2_CODE_MESSAGES: Readonly<
  Record<string, { readonly message: string; readonly title: string }>
> = {
  cross_origin_forbidden: {
    message: 'Permintaan tidak diizinkan dari alamat ini. Muat ulang halaman lalu coba lagi.',
    title: 'Permintaan ditolak',
  },
  email_already_verified: {
    message: 'Email akunmu sudah terverifikasi. Kamu bisa langsung melanjutkan.',
    title: 'Email sudah terverifikasi',
  },
  email_unavailable: {
    message: 'Pengiriman email sedang terganggu sementara. Tunggu sebentar lalu coba lagi.',
    title: 'Pengiriman email belum tersedia',
  },
  invalid_credentials: {
    message: 'Email atau kata sandi tidak cocok. Periksa kembali lalu coba login lagi.',
    title: 'Email atau kata sandi salah',
  },
  invalid_password: {
    title: 'Kata sandi belum sesuai',
    message:
      'Kata sandi harus 12 sampai 128 karakter, tanpa karakter kontrol, dan bukan spasi saja.',
  },
  invalid_password_reset_token: {
    title: 'Link reset tidak valid',
    message:
      'Link atur ulang kata sandi ini tidak valid, sudah pernah dipakai, atau bukan untuk atur ulang kata sandi. Minta link baru untuk melanjutkan.',
  },
  invalid_verification_token: {
    title: 'Link verifikasi tidak valid',
    message:
      'Link verifikasi ini tidak valid, sudah pernah dipakai, atau bukan untuk verifikasi email. Minta link baru dari akunmu.',
  },
  password_reset_token_expired: {
    title: 'Link reset sudah kedaluwarsa',
    message:
      'Link atur ulang kata sandi berlaku 30 menit dan sudah kedaluwarsa. Minta link baru untuk mengganti kata sandi.',
  },
  registration_conflict: {
    title: 'Pendaftaran tidak dapat diproses',
    message:
      'Pendaftaran dengan email ini tidak dapat diselesaikan. Coba login atau atur ulang kata sandi.',
  },
  registration_disabled: {
    title: 'Pendaftaran belum dibuka',
    message:
      'Pendaftaran akun baru dengan kata sandi belum dibuka untuk publik saat ini. Jika sudah punya akun, masuk lewat tab Login atau atur ulang kata sandi lewat emailmu.',
  },
  verification_token_expired: {
    title: 'Link verifikasi sudah kedaluwarsa',
    message:
      'Link verifikasi email berlaku 24 jam dan sudah kedaluwarsa. Login dulu lalu kirim ulang link verifikasi baru.',
  },
}

const EXPLICIT_503_ERROR_CODES = new Set(['email_unavailable', 'registration_disabled'])

function normalize503AccountError(
  error: ApiError,
  fieldErrors: Readonly<Record<string, string>>,
): NormalizedAccountError {
  const mapped = EXPLICIT_503_ERROR_CODES.has(error.code) ? V2_CODE_MESSAGES[error.code] : undefined
  if (mapped) {
    return {
      code: error.code,
      fieldErrors,
      message: mapped.message,
      status: error.status,
      title: mapped.title,
    }
  }
  return {
    code: error.code,
    fieldErrors,
    message: 'Server Beresin sedang tidak dapat dijangkau. Periksa koneksimu lalu coba lagi.',
    status: error.status,
    title: 'Koneksi terganggu',
  }
}

export function normalizeAccountV2Error(
  error: unknown,
  context: AccountV2ErrorContext,
): NormalizedAccountError {
  if (!isApiError(error)) {
    return {
      code: 'unexpected_error',
      fieldErrors: {},
      message: 'Permintaan belum dapat diproses. Periksa koneksimu lalu coba lagi.',
      status: 500,
      title: 'Terjadi kendala',
    }
  }

  const fieldErrors = mapProblemFieldErrors(error.errors)

  if (error.isNetworkError || error.status === 503) {
    return normalize503AccountError(error, fieldErrors)
  }

  if (error.status === 429) {
    const waitCopy = error.retryAfterSeconds
      ? `Tunggu ${error.retryAfterSeconds} detik sebelum mencoba lagi.`
      : 'Tunggu sebentar sebelum mencoba lagi.'
    return {
      code: error.code,
      fieldErrors,
      message: `Terlalu banyak percobaan dalam waktu singkat. ${waitCopy}`,
      retryAfterSeconds: error.retryAfterSeconds,
      status: 429,
      title: 'Batas percobaan tercapai',
    }
  }

  if (error.status === 405 && context === 'sign_out') {
    return {
      code: 'sign_out_unavailable',
      fieldErrors,
      status: 405,
      title: 'Keluar sesi belum tersedia saat ini',
      message:
        'Fitur keluar sesi belum aktif di server saat ini. Tutup jendela browser atau bersihkan cookie untuk mengakhiri sesi di perangkat ini.',
    }
  }

  const mapped = V2_CODE_MESSAGES[error.code]
  if (mapped) {
    return {
      code: error.code,
      fieldErrors,
      message: mapped.message,
      status: error.status,
      title: mapped.title,
    }
  }

  if (error.status === 401) {
    if (context === 'sign_in') {
      return {
        code: error.code,
        fieldErrors,
        message: V2_CODE_MESSAGES.invalid_credentials.message,
        status: 401,
        title: V2_CODE_MESSAGES.invalid_credentials.title,
      }
    }
    return {
      code: error.code,
      fieldErrors,
      message: 'Sesi akunmu sudah habis atau tidak aktif. Login ulang untuk melanjutkan.',
      status: 401,
      title: 'Sesi akun habis',
    }
  }

  if (error.status === 400 || error.status === 422) {
    return {
      code: error.code,
      fieldErrors,
      message: 'Periksa kembali isian yang ditandai lalu coba lagi.',
      status: error.status,
      title: 'Periksa kembali isianmu',
    }
  }

  return {
    code: error.code,
    fieldErrors,
    message: 'Terjadi kendala saat memproses permintaan. Coba beberapa saat lagi.',
    status: error.status,
    title: 'Terjadi kendala',
  }
}
