import type { HttpV2Transport, HttpV2TransportOptions } from './http-v2-transport'

import { createHttpV2Transport } from './http-v2-transport'
import { classifyHttpV2Problem } from './v2-problem'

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

export interface GetSessionOptionsV2 {
  readonly signal?: AbortSignal
  readonly suppressSessionExpiryNotification?: boolean
}

export interface AccountV2Transport {
  readonly confirmEmailVerification: (
    input: EmailVerificationConfirmInputV2,
  ) => Promise<EmailVerificationConfirmResultV2>
  readonly confirmPasswordReset: (
    input: PasswordResetConfirmInputV2,
  ) => Promise<PasswordResetConfirmResultV2>
  readonly getSession: (
    signalOrOptions?: AbortSignal | GetSessionOptionsV2,
  ) => Promise<AccountSessionV2>
  readonly registerPasswordAccount: (
    input: PasswordRegistrationInputV2,
  ) => Promise<AccountAuthResultV2>
  readonly requestPasswordReset: (
    input: PasswordResetRequestInputV2,
  ) => Promise<PasswordResetRequestReceiptV2>
  readonly resendEmailVerification: (
    input?: EmailVerificationResendInputV2,
  ) => Promise<EmailVerificationResendReceiptV2>
  readonly resolveReturnDestination: (returnTo?: string | null) => Promise<ReturnDestinationV2>
  readonly signInWithPassword: (input: PasswordSignInInputV2) => Promise<AccountAuthResultV2>
  readonly signOut: () => Promise<void>
}

export interface AccountV2TransportOptions extends HttpV2TransportOptions {
  readonly transport?: HttpV2Transport
}

const MAX_RETURN_TO_CODE_POINTS = 512

function normalizeOptionalReturnTo(returnTo: string | null | undefined): string | undefined {
  if (!returnTo) {
    return undefined
  }
  const trimmed = returnTo.trim()
  if (trimmed.length === 0 || [...trimmed].length > MAX_RETURN_TO_CODE_POINTS) {
    return undefined
  }
  return trimmed
}

function resolveGetSessionOptions(
  signalOrOptions: AbortSignal | GetSessionOptionsV2 | undefined,
): GetSessionOptionsV2 {
  if (!signalOrOptions) {
    return { suppressSessionExpiryNotification: true }
  }
  if (typeof AbortSignal !== 'undefined' && signalOrOptions instanceof AbortSignal) {
    return {
      signal: signalOrOptions,
      suppressSessionExpiryNotification: true,
    }
  }
  const opts = signalOrOptions as GetSessionOptionsV2
  return {
    signal: opts.signal,
    suppressSessionExpiryNotification: opts.suppressSessionExpiryNotification ?? true,
  }
}

export function createAccountV2Transport(
  options: AccountV2TransportOptions = {},
): AccountV2Transport {
  const http =
    options.transport ??
    createHttpV2Transport({
      baseUrl: options.baseUrl,
      fetchImpl: options.fetchImpl,
      onSessionExpired: options.onSessionExpired,
    })

  return {
    getSession(signalOrOptions?: AbortSignal | GetSessionOptionsV2): Promise<AccountSessionV2> {
      const resolved = resolveGetSessionOptions(signalOrOptions)
      return http.get<AccountSessionV2>('/session', {
        signal: resolved.signal,
        suppressSessionExpiryNotification: resolved.suppressSessionExpiryNotification,
      })
    },

    signOut(): Promise<void> {
      return http.delete<void>('/session')
    },

    signInWithPassword(input: PasswordSignInInputV2): Promise<AccountAuthResultV2> {
      const payload: Record<string, string> = {
        email: input.email,
        password: input.password,
      }
      const returnTo = normalizeOptionalReturnTo(input.returnTo)
      if (returnTo) {
        payload.returnTo = returnTo
      }
      return http.post<AccountAuthResultV2>('/session/password', payload, {
        suppressSessionExpiryNotification: true,
      })
    },

    registerPasswordAccount(input: PasswordRegistrationInputV2): Promise<AccountAuthResultV2> {
      const payload: Record<string, string> = {
        email: input.email,
        password: input.password,
      }
      const returnTo = normalizeOptionalReturnTo(input.returnTo)
      if (returnTo) {
        payload.returnTo = returnTo
      }
      return http.post<AccountAuthResultV2>('/accounts', payload, {
        suppressSessionExpiryNotification: true,
      })
    },

    resendEmailVerification(
      input?: EmailVerificationResendInputV2,
    ): Promise<EmailVerificationResendReceiptV2> {
      const payload: Record<string, string> = {}
      const returnTo = normalizeOptionalReturnTo(input?.returnTo)
      if (returnTo) {
        payload.returnTo = returnTo
      }
      return http.post<EmailVerificationResendReceiptV2>('/auth/email-verification/resend', payload)
    },

    confirmEmailVerification(
      input: EmailVerificationConfirmInputV2,
    ): Promise<EmailVerificationConfirmResultV2> {
      const payload: Record<string, string> = {
        token: input.token,
      }
      const returnTo = normalizeOptionalReturnTo(input.returnTo)
      if (returnTo) {
        payload.returnTo = returnTo
      }
      return http.post<EmailVerificationConfirmResultV2>(
        '/auth/email-verification/confirm',
        payload,
        { suppressSessionExpiryNotification: true },
      )
    },

    requestPasswordReset(
      input: PasswordResetRequestInputV2,
    ): Promise<PasswordResetRequestReceiptV2> {
      const payload: Record<string, string> = {
        email: input.email,
      }
      const returnTo = normalizeOptionalReturnTo(input.returnTo)
      if (returnTo) {
        payload.returnTo = returnTo
      }
      return http.post<PasswordResetRequestReceiptV2>('/auth/password-reset/request', payload, {
        suppressSessionExpiryNotification: true,
      })
    },

    confirmPasswordReset(
      input: PasswordResetConfirmInputV2,
    ): Promise<PasswordResetConfirmResultV2> {
      const payload: Record<string, string> = {
        newPassword: input.newPassword,
        token: input.token,
      }
      const returnTo = normalizeOptionalReturnTo(input.returnTo)
      if (returnTo) {
        payload.returnTo = returnTo
      }
      return http.post<PasswordResetConfirmResultV2>('/auth/password-reset/confirm', payload, {
        suppressSessionExpiryNotification: true,
      })
    },

    resolveReturnDestination(returnTo?: string | null): Promise<ReturnDestinationV2> {
      const normalized = normalizeOptionalReturnTo(returnTo)
      const payload = normalized ? { returnTo: normalized } : {}
      return http.post<ReturnDestinationV2>('/session/return-destination', payload)
    },
  }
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
    message: 'Email atau kata sandi tidak cocok. Periksa kembali lalu coba masuk lagi.',
    title: 'Email atau kata sandi salah',
  },
  invalid_password: {
    title: 'Kata sandi belum sesuai',
    message:
      'Kata sandi harus 12 sampai 128 karakter, tanpa karakter kontrol, dan bukan spasi saja.',
  },
  invalid_password_reset_token: {
    title: 'Tautan reset tidak valid',
    message:
      'Tautan atur ulang kata sandi ini tidak valid, sudah pernah dipakai, atau bukan untuk atur ulang kata sandi. Minta tautan baru untuk melanjutkan.',
  },
  invalid_verification_token: {
    title: 'Tautan verifikasi tidak valid',
    message:
      'Tautan verifikasi ini tidak valid, sudah pernah dipakai, atau bukan untuk verifikasi email. Minta tautan baru dari akunmu.',
  },
  password_reset_token_expired: {
    title: 'Tautan reset sudah kedaluwarsa',
    message:
      'Tautan atur ulang kata sandi berlaku 30 menit dan sudah kedaluwarsa. Minta tautan baru untuk mengganti kata sandi.',
  },
  registration_conflict: {
    title: 'Pendaftaran tidak dapat diproses',
    message:
      'Pendaftaran dengan email ini tidak dapat diselesaikan. Coba masuk atau atur ulang kata sandi.',
  },
  registration_disabled: {
    title: 'Pendaftaran belum dibuka',
    message:
      'Pendaftaran akun baru dengan kata sandi belum dibuka untuk publik saat ini. Jika sudah punya akun, masuk lewat tab Masuk atau atur ulang kata sandi lewat emailmu.',
  },
  verification_token_expired: {
    title: 'Tautan verifikasi sudah kedaluwarsa',
    message:
      'Tautan verifikasi email berlaku 24 jam dan sudah kedaluwarsa. Masuk dulu lalu kirim ulang tautan verifikasi baru.',
  },
}

export function normalizeAccountV2Error(
  error: unknown,
  context: AccountV2ErrorContext,
): NormalizedAccountError {
  const summary = classifyHttpV2Problem(error)

  if (summary.category === 'registration_disabled') {
    const copy = V2_CODE_MESSAGES.registration_disabled
    return {
      code: summary.code,
      fieldErrors: summary.fieldErrors,
      message: copy.message,
      status: summary.status,
      title: copy.title,
    }
  }

  if (summary.category === 'network' || summary.category === 'unavailable') {
    if (summary.code === 'email_unavailable') {
      const copy = V2_CODE_MESSAGES.email_unavailable
      return {
        code: summary.code,
        fieldErrors: summary.fieldErrors,
        message: copy.message,
        status: summary.status,
        title: copy.title,
      }
    }
    return {
      code: summary.code,
      fieldErrors: summary.fieldErrors,
      message: 'Server Beresin sedang tidak dapat dijangkau. Periksa koneksimu lalu coba lagi.',
      retryAfterSeconds: summary.retryAfterSeconds,
      status: summary.status,
      title: 'Koneksi terganggu',
    }
  }

  if (summary.category === 'rate_limited') {
    const waitCopy = summary.retryAfterSeconds
      ? `Tunggu ${summary.retryAfterSeconds} detik sebelum mencoba lagi.`
      : 'Tunggu sebentar sebelum mencoba lagi.'
    return {
      code: summary.code,
      fieldErrors: summary.fieldErrors,
      message: `Terlalu banyak percobaan dalam waktu singkat. ${waitCopy}`,
      retryAfterSeconds: summary.retryAfterSeconds,
      status: 429,
      title: 'Batas percobaan tercapai',
    }
  }

  const mapped = V2_CODE_MESSAGES[summary.code]
  if (mapped) {
    return {
      code: summary.code,
      fieldErrors: summary.fieldErrors,
      message: mapped.message,
      status: summary.status,
      title: mapped.title,
    }
  }

  if (summary.category === 'credentials' || (summary.status === 401 && context === 'sign_in')) {
    return {
      code: summary.code,
      fieldErrors: summary.fieldErrors,
      message: V2_CODE_MESSAGES.invalid_credentials.message,
      status: 401,
      title: V2_CODE_MESSAGES.invalid_credentials.title,
    }
  }

  if (summary.isSessionExpired) {
    return {
      code: summary.code,
      fieldErrors: summary.fieldErrors,
      message: 'Sesi akunmu sudah habis atau tidak aktif. Masuk ulang untuk melanjutkan.',
      status: 401,
      title: 'Sesi akun habis',
    }
  }

  if (summary.category === 'validation') {
    return {
      code: summary.code,
      fieldErrors: summary.fieldErrors,
      message: 'Periksa kembali isian yang ditandai lalu coba lagi.',
      status: summary.status,
      title: 'Periksa kembali isianmu',
    }
  }

  return {
    code: summary.code,
    fieldErrors: summary.fieldErrors,
    message: 'Permintaan belum dapat diproses saat ini. Coba beberapa saat lagi.',
    status: summary.status,
    title: 'Terjadi kendala',
  }
}
