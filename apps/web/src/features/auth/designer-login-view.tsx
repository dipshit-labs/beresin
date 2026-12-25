'use client'

import type { FormEvent } from 'react'

import type { ApiTransport } from '@/lib/api'

import { ArrowRight, Eye, EyeOff, Lock, Mail } from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { BrandMark } from '@/components/brand/brand-mark'
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  TextInput,
} from '@/components/ui'
import {
  getApiClient,
  isMockApiMode,
  MOCK_DESIGNER_EMAIL,
  MOCK_DESIGNER_PASSWORD,
  MOCK_DESIGNER_SLUG,
  normalizeApiError,
} from '@/lib/api'

import { resolveSafeNextPath } from './login-helpers'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/
const EMAIL_INPUT_ID = 'designer-login-email'
const PASSWORD_INPUT_ID = 'designer-login-password'

export interface DesignerLoginViewProps {
  readonly api?: ApiTransport
  readonly checkExistingSession?: boolean
  readonly demoMode?: boolean
  readonly mockMode?: boolean
  readonly nextPath?: string | null
  readonly onAuthenticated?: (targetPath: string) => void
}

export function DesignerLoginView({
  api,
  checkExistingSession = true,
  demoMode = false,
  mockMode,
  nextPath,
  onAuthenticated,
}: DesignerLoginViewProps) {
  const router = useRouter()
  const client = api ?? getApiClient()
  const isMock = mockMode ?? isMockApiMode()
  const targetPath = resolveSafeNextPath(nextPath)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({})
  const [formError, setFormError] = useState<{ message: string; title: string } | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!checkExistingSession || demoMode) {
      return
    }
    let cancelled = false

    async function checkSession() {
      try {
        await client.getDesignerSession()
        if (!cancelled) {
          if (onAuthenticated) {
            onAuthenticated(targetPath)
          } else {
            router.replace(targetPath)
          }
        }
      } catch {
        // Unauthenticated visitors remain on the login screen.
      }
    }

    void checkSession()
    return () => {
      cancelled = true
    }
  }, [checkExistingSession, client, demoMode, onAuthenticated, router, targetPath])

  function validateForm(): { email?: string; password?: string } {
    const errors: { email?: string; password?: string } = {}
    const trimmedEmail = email.trim()

    if (!trimmedEmail) {
      errors.email = 'Masukkan alamat email akun desainer Anda.'
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      errors.email = 'Format email belum valid. Contoh: nama@studio.id.'
    }

    if (!password) {
      errors.password = 'Masukkan kata sandi akun desainer Anda.'
    }

    return errors
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    const nextFieldErrors = validateForm()
    setFieldErrors(nextFieldErrors)

    if (nextFieldErrors.email) {
      document.getElementById(EMAIL_INPUT_ID)?.focus()
      return
    }
    if (nextFieldErrors.password) {
      document.getElementById(PASSWORD_INPUT_ID)?.focus()
      return
    }

    await authenticate(() => client.signInDesigner({ email: email.trim(), password }))
  }

  async function authenticate(action: () => Promise<unknown>) {
    setFormError(null)
    setSubmitting(true)
    try {
      await action()

      if (!mountedRef.current) {
        return
      }

      if (onAuthenticated) {
        onAuthenticated(targetPath)
      } else {
        router.replace(targetPath)
      }
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      const normalized = normalizeApiError(error, 'auth')
      setFormError({
        message: normalized.message,
        title: normalized.title,
      })
    } finally {
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  return (
    <div className="bg-surface-canvas text-ink-primary flex min-h-dvh flex-col justify-between px-4 py-10 sm:px-6">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6">
        <div className="flex flex-col items-start gap-3">
          <Link
            aria-label="Beranda Beresin"
            className="focus-visible:outline-ring-focus rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
            href="/"
          >
            <BrandMark priority size="md" />
          </Link>
          <div className="space-y-1">
            <h1 className="text-ink-primary text-2xl font-semibold tracking-tight text-balance">
              Masuk ke Ruang Kerja Desainer
            </h1>
            <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
              Kelola katalog layanan, jam kerja, status penerimaan, dan pesanan klien dalam satu
              ruang kerja pribadi.
            </p>
          </div>
        </div>

        <Card padding="lg" variant="elevated">
          <CardHeader>
            <CardTitle>Akun Desainer</CardTitle>
            <CardDescription>
              Sesi diamankan menggunakan cookie HTTP-only yang terikat ke ruang kerja Anda.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5">
            {formError ? (
              <Alert description={formError.message} title={formError.title} variant="danger" />
            ) : null}

            {demoMode ? (
              <Button
                fullWidth
                loading={submitting}
                loadingText="Memulai sesi demo…"
                type="button"
                onClick={() => void authenticate(() => client.startDemoDesignerSession())}
              >
                Masuk sebagai Desainer demo
              </Button>
            ) : null}

            <form noValidate className="space-y-4" onSubmit={handleSubmit}>
              <TextInput
                required
                autoComplete="email"
                error={fieldErrors.email}
                id={EMAIL_INPUT_ID}
                inputMode="email"
                label="Email"
                name="email"
                placeholder="nama@studio.id"
                prefix={<Mail aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
                type="email"
                value={email}
                onChange={event => {
                  setEmail(event.currentTarget.value)
                  if (fieldErrors.email) {
                    setFieldErrors(prev => ({ ...prev, email: undefined }))
                  }
                }}
              />

              <TextInput
                required
                autoComplete="current-password"
                error={fieldErrors.password}
                id={PASSWORD_INPUT_ID}
                label="Kata sandi"
                name="password"
                placeholder="Masukkan kata sandi"
                prefix={<Lock aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={event => {
                  setPassword(event.currentTarget.value)
                  if (fieldErrors.password) {
                    setFieldErrors(prev => ({ ...prev, password: undefined }))
                  }
                }}
                suffix={
                  <button
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                    aria-pressed={showPassword}
                    className="text-ink-muted hover:text-ink-primary focus-visible:outline-ring-focus inline-flex size-7 cursor-pointer items-center justify-center rounded-md transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2"
                    type="button"
                    onClick={() => setShowPassword(prev => !prev)}
                  >
                    {showPassword ? (
                      <EyeOff aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                    ) : (
                      <Eye aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                    )}
                  </button>
                }
              />

              <Button
                fullWidth
                loading={submitting}
                loadingText="Memeriksa sesi…"
                type="submit"
                rightIcon={
                  <ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                }
              >
                Masuk ke ruang kerja
              </Button>
            </form>

            {isMock ? (
              <Alert title="Mode kontrak tiruan (mock) aktif" variant="info">
                <p className="mt-1 text-xs leading-relaxed">
                  Gunakan akun contoh{' '}
                  <code className="font-mono font-semibold">{MOCK_DESIGNER_EMAIL}</code> dengan
                  sandi <code className="font-mono font-semibold">{MOCK_DESIGNER_PASSWORD}</code>.
                </p>
              </Alert>
            ) : null}
          </CardContent>
        </Card>

        <div className="text-ink-secondary flex flex-wrap items-center justify-between gap-2 text-xs">
          <Link
            className="text-brand-primary focus-visible:outline-ring-focus rounded-xs font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
            href={`/designers/${MOCK_DESIGNER_SLUG}`}
          >
            Lihat halaman layanan publik demo
          </Link>
          <Link
            className="text-ink-muted hover:text-ink-primary focus-visible:outline-ring-focus rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2"
            href="/"
          >
            Kembali ke beranda
          </Link>
        </div>
      </div>

      <footer className="text-ink-muted mx-auto mt-8 w-full max-w-md text-center text-xs">
        Beresin &middot; Urusannya beres, fokusmu berkarya.
      </footer>
    </div>
  )
}

export function DesignerLoginRouteClient() {
  const searchParams = useSearchParams()
  return (
    <DesignerLoginView
      demoMode={searchParams.get('demo') === '1'}
      nextPath={searchParams.get('next')}
    />
  )
}
