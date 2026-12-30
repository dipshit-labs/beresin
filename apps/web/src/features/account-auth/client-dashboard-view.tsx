'use client'

import type { AccountSessionV2, AccountV2Transport } from '@/lib/api/account-v2'

import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Info,
  LogOut,
  Mail,
  ShieldAlert,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { ConfirmDialog } from '@/components/ui/dialog'
import { getAccountV2Client, normalizeAccountV2Error } from '@/lib/api/account-v2'

import { buildAuthPath, DASHBOARD_PATH } from './account-return'
import { AccountShell } from './account-shell'
import { M01_STYLES } from './m01-styles'

export interface ClientDashboardViewProps {
  readonly api?: AccountV2Transport
  readonly initialFallback?: boolean
  readonly onNavigate?: (destination: string) => void
}

type DashboardState =
  | { readonly status: 'loading' }
  | { readonly status: 'expired' }
  | { readonly message: string; readonly status: 'error'; readonly title: string }
  | { readonly session: AccountSessionV2; readonly status: 'ready' }

export function ClientDashboardView({
  api,
  initialFallback = false,
  onNavigate,
}: ClientDashboardViewProps) {
  const client = api ?? getAccountV2Client()
  const router = useRouter()

  const [state, setState] = useState<DashboardState>({ status: 'loading' })
  const [reloadCount, setReloadCount] = useState(0)
  const [signOutDialogOpen, setSignOutDialogOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [liveMessage, setLiveMessage] = useState('')

  const mountedRef = useRef(true)
  const prevStatusRef = useRef<DashboardState['status']>('loading')

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (prevStatusRef.current !== state.status && state.status === 'expired') {
      document.getElementById('expired-heading')?.focus()
    }
    prevStatusRef.current = state.status
  }, [state.status])

  useEffect(() => {
    const controller = new AbortController()

    async function loadSession() {
      try {
        const session = await client.getSession(controller.signal)
        if (!mountedRef.current || controller.signal.aborted) {
          return
        }
        setState({ session, status: 'ready' })
      } catch (error) {
        if (!mountedRef.current || controller.signal.aborted) {
          return
        }
        const normalized = normalizeAccountV2Error(error, 'session')
        if (normalized.status === 401) {
          setState({ status: 'expired' })
          setLiveMessage('Sesi akunmu sudah habis. Login ulang untuk melanjutkan.')
          return
        }
        setState({
          message: normalized.message,
          status: 'error',
          title: normalized.title,
        })
      }
    }

    void loadSession()
    return () => {
      controller.abort()
    }
  }, [client, reloadCount])

  function navigateTo(destination: string) {
    if (onNavigate) {
      onNavigate(destination)
    } else {
      router.push(destination)
    }
  }

  async function handleConfirmSignOut() {
    if (signingOut) {
      return
    }
    setSigningOut(true)
    setSignOutError(null)
    setLiveMessage('Mengakhiri sesi akun…')

    try {
      await client.signOut()
      if (!mountedRef.current) {
        return
      }
      setSignOutDialogOpen(false)
      setState({ status: 'expired' })
      setLiveMessage('Kamu sudah keluar dari akun ini.')
      navigateTo(buildAuthPath({ reason: 'signed_out' }))
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      const normalized = normalizeAccountV2Error(error, 'sign_out')
      if (normalized.status === 401) {
        setSignOutDialogOpen(false)
        setState({ status: 'expired' })
        navigateTo(buildAuthPath({ reason: 'session_expired' }))
        return
      }
      setSignOutDialogOpen(false)
      setSignOutError({
        message: normalized.message,
        title: normalized.title,
      })
    } finally {
      if (mountedRef.current) {
        setSigningOut(false)
      }
    }
  }

  if (state.status === 'loading') {
    return (
      <AccountShell liveMessage={liveMessage} routeLabel="Dashboard Klien" surface="work">
        <div
          aria-busy="true"
          className="mx-auto flex w-full max-w-[1120px] flex-col gap-4"
          role="status"
        >
          <span className={`${M01_STYLES.chipNeutral} self-start`}>Memeriksa sesi</span>
          <h1 className={`${M01_STYLES.displayHeading} text-2xl`} tabIndex={-1}>
            Memuat Dashboard Klien…
          </h1>
          <p className="text-warm-ink-secondary text-sm">
            Memastikan sesi akunmu masih aktif di server.
          </p>
        </div>
      </AccountShell>
    )
  }

  if (state.status === 'expired') {
    return (
      <AccountShell liveMessage={liveMessage} routeLabel="Sesi habis" surface="public">
        <div className="mx-auto w-full max-w-[440px]">
          <section
            aria-labelledby="expired-heading"
            className={`${M01_STYLES.card} flex flex-col gap-4 p-5 sm:p-6`}
          >
            <span className={`${M01_STYLES.chipDanger} self-start`}>
              <ShieldAlert aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
              <span>Sesi habis</span>
            </span>

            <div className="space-y-1.5">
              <h1
                className={`${M01_STYLES.displayHeading} text-2xl`}
                id="expired-heading"
                tabIndex={-1}
              >
                Sesi akunmu sudah habis
              </h1>
              <p className="text-warm-ink-secondary text-sm leading-relaxed">
                Login ulang untuk membuka Dashboard Klien. Draft brief dan file valid di browser ini
                tetap tersimpan.
              </p>
            </div>

            <div className="flex flex-col gap-2.5 pt-1">
              <Link
                className={`${M01_STYLES.btnPrimary} w-full`}
                href={buildAuthPath({
                  reason: 'session_expired',
                  returnTo: DASHBOARD_PATH,
                })}
              >
                Login ulang
              </Link>
              <Link className={`${M01_STYLES.btnOutline} w-full`} href="/">
                Kembali ke beranda
              </Link>
            </div>
          </section>
        </div>
      </AccountShell>
    )
  }

  if (state.status === 'error') {
    return (
      <AccountShell liveMessage={liveMessage} routeLabel="Dashboard Klien" surface="work">
        <div className="mx-auto w-full max-w-[440px]">
          <section
            aria-labelledby="dash-error-heading"
            className={`${M01_STYLES.card} flex flex-col gap-4 p-5 sm:p-6`}
          >
            <div className={M01_STYLES.noticeDanger} role="alert">
              <AlertCircle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
                strokeWidth={1.75}
              />
              <div className="space-y-0.5">
                <p className="font-semibold">{state.title}</p>
                <p>{state.message}</p>
              </div>
            </div>
            <h1
              className={`${M01_STYLES.displayHeading} text-xl`}
              id="dash-error-heading"
              tabIndex={-1}
            >
              Dashboard Klien belum dapat dimuat
            </h1>
            <button
              className={`${M01_STYLES.btnPrimary} w-full`}
              type="button"
              onClick={() => {
                setState({ status: 'loading' })
                setReloadCount(count => count + 1)
              }}
            >
              Coba lagi
            </button>
          </section>
        </div>
      </AccountShell>
    )
  }

  const { session } = state
  const hasWorkspace = Boolean(session.workspaceId)

  return (
    <AccountShell
      liveMessage={liveMessage}
      routeLabel="Dashboard Klien"
      surface="work"
      headerRight={
        <>
          {hasWorkspace ? (
            <Link
              className={`${M01_STYLES.btnOutline} min-h-9 px-3 py-1.5 text-xs sm:text-sm`}
              href="/workspace/inbox"
            >
              <span>Workspace</span>
              <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            </Link>
          ) : null}
          <button
            className={`${M01_STYLES.btnOutline} min-h-9 px-3 py-1.5 text-xs sm:text-sm`}
            type="button"
            onClick={() => setSignOutDialogOpen(true)}
          >
            <LogOut aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Keluar</span>
          </button>
        </>
      }
    >
      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h1
              className={`${M01_STYLES.displayHeading} text-[1.75rem]`}
              id="dashboard-heading"
              tabIndex={-1}
            >
              Dashboard Klien
            </h1>
            <p className="text-warm-ink-secondary text-sm">
              Pantau brief, Proposal, dan proyekmu di satu tempat.
            </p>
          </div>
          <Link className={M01_STYLES.btnPrimary} href="/">
            Kembali ke beranda
          </Link>
        </div>

        {initialFallback ? (
          <div className={M01_STYLES.noticeInfo} role="status">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
            <p>
              Tujuan halaman sebelumnya tidak bisa dibuka dengan akun ini, jadi kamu diarahkan ke
              Dashboard Klien.
            </p>
          </div>
        ) : null}

        {signOutError ? (
          <div className={M01_STYLES.noticeDanger} role="alert">
            <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
            <div className="space-y-0.5">
              <p className="font-semibold">{signOutError.title}</p>
              <p>{signOutError.message}</p>
            </div>
          </div>
        ) : null}

        {!session.emailVerified ? (
          <div className={M01_STYLES.noticeWarning} role="status">
            <Mail aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
            <div className="flex flex-1 flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="font-semibold">Verifikasi email belum selesai</p>
                <p>
                  Email akun ini belum terverifikasi. Verifikasi emailmu dulu sebelum mengirim brief
                  baru.
                </p>
              </div>
              <Link
                className={`${M01_STYLES.btnPrimary} min-h-9 px-3.5 py-1.5 text-sm`}
                href="/auth/email-verification"
              >
                Verifikasi email
              </Link>
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section
            aria-labelledby="commissions-heading"
            className={`${M01_STYLES.card} p-5 lg:col-span-8`}
          >
            <div className="border-warm-ink/11 flex items-center justify-between gap-2 border-b pb-3">
              <h2 className={`${M01_STYLES.displayHeading} text-base`} id="commissions-heading">
                Komisi milikmu
              </h2>
              <span className="text-warm-ink-muted text-xs tabular-nums">0 aktif</span>
            </div>
            <div className="py-6">
              <p className="text-sm font-semibold">Belum ada komisi</p>
              <p className="text-warm-ink-secondary mt-1 text-sm leading-relaxed">
                Brief yang kamu kirim secara eksplisit akan tampil di sini bersama status
                Proposalnya. Login saja tidak pernah mengirim brief secara otomatis.
              </p>
            </div>
          </section>

          <aside className={`${M01_STYLES.card} flex flex-col gap-3 p-5 lg:col-span-4`}>
            <h2 className={`${M01_STYLES.displayHeading} text-base`}>Status akun</h2>
            <div className="flex flex-wrap items-center gap-2">
              {session.emailVerified ? (
                <span className={M01_STYLES.chipSuccess}>
                  <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
                  <span>Email terverifikasi</span>
                </span>
              ) : (
                <span className={M01_STYLES.chipWarning}>
                  <Mail aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
                  <span>Belum terverifikasi</span>
                </span>
              )}
            </div>
            <p className="text-warm-ink-secondary text-sm leading-relaxed">
              {hasWorkspace
                ? 'Akun ini juga memiliki Workspace Desainer. Kamu bisa berpindah kapan saja tanpa login ulang.'
                : 'Akun Klien siap dipakai lintas desainer tanpa perlu membuat Workspace.'}
            </p>
          </aside>
        </div>
      </div>

      <ConfirmDialog
        cancelLabel="Tetap login"
        confirmLabel="Keluar"
        confirmVariant="danger"
        description="Sesi di browser ini akan dicabut di server. Kamu perlu login ulang untuk membuka halaman privat."
        loading={signingOut}
        open={signOutDialogOpen}
        title="Keluar dari akun ini?"
        onClose={() => setSignOutDialogOpen(false)}
        onConfirm={() => void handleConfirmSignOut()}
        details={
          <p className="text-sm leading-relaxed">
            Draft brief yang belum dikirim di tab ini tetap tersimpan sampai tab ditutup.
          </p>
        }
      />
    </AccountShell>
  )
}

export function ClientDashboardRouteClient() {
  const searchParams = useSearchParams()
  return <ClientDashboardView initialFallback={searchParams.get('fallback') === '1'} />
}
