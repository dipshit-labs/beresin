'use client'

import type { ApiTransport, DemoLauncher } from '@/lib/api'

import {
  ArrowRight,
  Briefcase,
  Clock,
  FileCheck2,
  MessageSquare,
  Sparkles,
  UserCheck,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { PublicServiceShell } from '@/components/layouts'
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  ErrorState,
  SkeletonCard,
  useToast,
} from '@/components/ui'
import {
  getApiClient,
  isMockApiMode,
  MOCK_CLARIFICATION_COMMISSION_ID,
  MOCK_PROPOSAL_COMMISSION_ID,
  normalizeApiError,
} from '@/lib/api'
import { formatDateTimeWib } from '@/lib/format'

import { DemoMagicLinkBanner } from './demo-magic-link-banner'
import { resolveSafeAppUrl } from './url-safety'

export interface DemoLauncherViewProps {
  readonly api?: ApiTransport
  readonly onDesignerEntered?: (destination: string) => void
  readonly showMockShortcuts?: boolean
}

type LauncherState =
  | { readonly status: 'loading' }
  | {
      readonly code: string
      readonly message: string
      readonly status: 'error'
      readonly title: string
    }
  | { readonly data: DemoLauncher; readonly status: 'ready' }

export function DemoLauncherView({
  api,
  onDesignerEntered,
  showMockShortcuts = isMockApiMode(),
}: DemoLauncherViewProps) {
  const client = api ?? getApiClient()
  const router = useRouter()
  const { toast } = useToast()

  const [state, setState] = useState<LauncherState>({ status: 'loading' })
  const [reloadCount, setReloadCount] = useState(0)
  const [enteringDesigner, setEnteringDesigner] = useState(false)
  const [actionError, setActionError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [generatingScenario, setGeneratingScenario] = useState<'proposal' | 'clarification' | null>(
    null,
  )
  const [demoMagicLink, setDemoMagicLink] = useState<{
    readonly label: string
    readonly url: string
  } | null>(null)

  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function loadLauncher() {
      try {
        const data = await client.getDemoLauncher()
        if (!cancelled) {
          setState({ data, status: 'ready' })
        }
      } catch (error) {
        if (cancelled) {
          return
        }
        const normalized = normalizeApiError(error, 'demo')
        setState({
          code: normalized.code,
          message: normalized.message,
          status: 'error',
          title: normalized.title,
        })
      }
    }

    void loadLauncher()
    return () => {
      cancelled = true
    }
  }, [client, reloadCount])

  async function handleEnterDesignerDemo() {
    if (enteringDesigner) {
      return
    }
    setActionError(null)
    setEnteringDesigner(true)

    try {
      await client.startDemoDesignerSession()
      if (!mountedRef.current) {
        return
      }
      toast({
        description: 'Sesi Desainer demo aktif pada ruang kerja terisolasi.',
        title: 'Masuk sebagai Desainer demo',
        variant: 'success',
      })
      const destination = '/workspace/services'
      if (onDesignerEntered) {
        onDesignerEntered(destination)
      } else {
        router.push(destination)
      }
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      const normalized = normalizeApiError(error, 'demo')
      setActionError({ message: normalized.message, title: normalized.title })
    } finally {
      if (mountedRef.current) {
        setEnteringDesigner(false)
      }
    }
  }

  async function handleGenerateDemoPortalLink(scenario: 'proposal' | 'clarification') {
    if (generatingScenario !== null) {
      return
    }
    setActionError(null)
    setGeneratingScenario(scenario)
    const commissionId =
      scenario === 'proposal' ? MOCK_PROPOSAL_COMMISSION_ID : MOCK_CLARIFICATION_COMMISSION_ID
    const label =
      scenario === 'proposal'
        ? 'Tautan demo portal Klien (Proposal aktif siap ditinjau)'
        : 'Tautan demo portal Klien (Klarifikasi menunggu jawaban)'

    try {
      const receipt = await client.resendGuestVerification(commissionId)
      if (!mountedRef.current) {
        return
      }
      if (receipt.demoVerificationUrl) {
        setDemoMagicLink({ label, url: receipt.demoVerificationUrl })
      } else {
        toast({
          title: 'Permintaan diproses',
          variant: 'info',
          description:
            'Permintaan tautan dikirim. Pada mode non-demo, tautan hanya dikirim ke email klien.',
        })
      }
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      const normalized = normalizeApiError(error, 'demo')
      setActionError({ message: normalized.message, title: normalized.title })
    } finally {
      if (mountedRef.current) {
        setGeneratingScenario(null)
      }
    }
  }

  const demoNoticeBanner = (
    <Alert
      description="Lingkungan ini memakai ruang kerja demo bersama yang terisolasi dari data live dan direset otomatis setiap 24 jam. Kredensial akun demo tidak dapat diubah atau dihapus."
      title="Lingkungan demo interaktif tanpa pendaftaran"
      variant="info"
    />
  )

  const safeClientUrl =
    (state.status === 'ready' ? resolveSafeAppUrl(state.data.clientUrl) : null) ??
    '/designers/demo-studio'

  return (
    <PublicServiceShell
      banner={demoNoticeBanner}
      footerMeta="Lingkungan demo terisolasi · Reset otomatis 24 jam"
      subtitle="Pilih peran untuk langsung mencoba alur Beresin dari sisi Desainer maupun Klien tamu tanpa mendaftar akun."
      title="Peluncur Demo Beresin"
      headerActions={
        <Link
          className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-9 items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
          href="/"
        >
          Beranda
        </Link>
      }
    >
      {state.status === 'loading' ? (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : state.status === 'error' ? (
        <ErrorState
          description={state.message}
          errorCode={state.code}
          title={state.title}
          onRetry={() => {
            setState({ status: 'loading' })
            setReloadCount(count => count + 1)
          }}
        />
      ) : (
        <div className="space-y-6">
          {actionError ? (
            <Alert
              description={actionError.message}
              title={actionError.title}
              variant="danger"
              onDismiss={() => setActionError(null)}
            />
          ) : null}

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <Card className="flex flex-col justify-between" padding="lg" variant="elevated">
              <div className="space-y-4">
                <div className="bg-brand-primary-soft text-brand-primary border-brand-primary-border flex size-11 items-center justify-center rounded-xl border">
                  <Briefcase aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                </div>

                <CardHeader>
                  <CardTitle>Masuk sebagai Desainer demo</CardTitle>
                  <CardDescription>
                    Buka ruang kerja studio demo langsung dengan sesi desainer terautentikasi tanpa
                    mengetik kata sandi.
                  </CardDescription>
                </CardHeader>

                <CardContent>
                  <ul className="text-ink-secondary list-disc space-y-1.5 ps-4 text-sm leading-relaxed">
                    <li>
                      Kelola layanan publik, contoh karya, aturan revisi, dan pertanyaan brief.
                    </li>
                    <li>
                      Atur jam kerja, pengecualian kalender, dan sakelar buka/tutup penerimaan.
                    </li>
                    <li>Terisolasi penuh di ruang kerja demo studio.</li>
                  </ul>
                </CardContent>
              </div>

              <CardFooter className="mt-6 pt-4">
                <Button
                  fullWidth
                  loading={enteringDesigner}
                  variant="primary"
                  onClick={() => void handleEnterDesignerDemo()}
                  rightIcon={
                    <ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                  }
                >
                  Masuk sebagai Desainer demo
                </Button>
              </CardFooter>
            </Card>

            <Card className="flex flex-col justify-between" padding="lg" variant="elevated">
              <div className="space-y-4">
                <div className="bg-brand-accent-soft text-brand-accent-foreground border-brand-accent/30 flex size-11 items-center justify-center rounded-xl border">
                  <UserCheck aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                </div>

                <CardHeader>
                  <CardTitle>Coba sebagai Klien</CardTitle>
                  <CardDescription>
                    Jelajahi katalog layanan publik demo, ajukan brief singkat dengan lampiran, dan
                    uji portal klien privat lewat tautan verifikasi.
                  </CardDescription>
                </CardHeader>

                <CardContent>
                  <ul className="text-ink-secondary list-disc space-y-1.5 ps-4 text-sm leading-relaxed">
                    <li>Tanpa pendaftaran akun klien — cukup kirim brief dan verifikasi tautan.</li>
                    <li>Mode demo otomatis menampilkan tautan verifikasi baru di banner bantu.</li>
                    <li>Coba balas klarifikasi serta terima atau minta perubahan pada Proposal.</li>
                  </ul>
                </CardContent>
              </div>

              <CardFooter className="mt-6 flex-col items-stretch gap-2.5 pt-4">
                <Link
                  className="bg-surface-card text-ink-primary border-border-strong hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                  href={safeClientUrl}
                >
                  <span>Coba sebagai Klien</span>
                  <ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                </Link>
              </CardFooter>
            </Card>
          </div>

          {showMockShortcuts ? (
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Sparkles
                    aria-hidden="true"
                    className="text-brand-accent-foreground size-4 shrink-0"
                    strokeWidth={1.75}
                  />
                  <CardTitle>Pintasan Portal Klien Demo (Mode Mock)</CardTitle>
                </div>
                <CardDescription>
                  Buat tautan verifikasi sekali pakai (15 menit) untuk langsung mencoba portal
                  komisi simulasi yang sudah memiliki Proposal aktif atau Klarifikasi tertunda.
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-3">
                  <Button
                    loading={generatingScenario === 'proposal'}
                    size="sm"
                    variant="outline"
                    onClick={() => void handleGenerateDemoPortalLink('proposal')}
                    leftIcon={
                      <FileCheck2
                        aria-hidden="true"
                        className="size-4 shrink-0"
                        strokeWidth={1.75}
                      />
                    }
                  >
                    Buat tautan demo Proposal aktif
                  </Button>

                  <Button
                    loading={generatingScenario === 'clarification'}
                    size="sm"
                    variant="outline"
                    onClick={() => void handleGenerateDemoPortalLink('clarification')}
                    leftIcon={
                      <MessageSquare
                        aria-hidden="true"
                        className="size-4 shrink-0"
                        strokeWidth={1.75}
                      />
                    }
                  >
                    Buat tautan demo Klarifikasi
                  </Button>
                </div>

                {demoMagicLink ? (
                  <DemoMagicLinkBanner title={demoMagicLink.label} url={demoMagicLink.url} />
                ) : null}

                <p className="text-ink-muted flex items-center gap-1.5 text-xs">
                  <Clock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                  <span>
                    Jadwal reset otomatis ruang kerja demo berikutnya:{' '}
                    <strong className="text-ink-secondary font-medium tabular-nums">
                      {formatDateTimeWib(state.data.nextResetAt)}
                    </strong>
                  </span>
                </p>
              </CardContent>
            </Card>
          ) : (
            <p className="text-ink-muted flex items-center gap-1.5 text-xs">
              <Clock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>
                Jadwal reset otomatis ruang kerja demo berikutnya:{' '}
                <strong className="text-ink-secondary font-medium tabular-nums">
                  {formatDateTimeWib(state.data.nextResetAt)}
                </strong>
              </span>
            </p>
          )}
        </div>
      )}
    </PublicServiceShell>
  )
}
