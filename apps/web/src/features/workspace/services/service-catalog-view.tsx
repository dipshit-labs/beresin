'use client'

import type { Service } from '@/lib/api'

import {
  Archive,
  Briefcase,
  Clock,
  ExternalLink,
  Image as ImageIcon,
  Pencil,
  Plus,
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'

import {
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  SkeletonCard,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from '@/components/ui'
import { useWorkspace } from '@/features/workspace/workspace-context'
import { WorkspaceFrame } from '@/features/workspace/workspace-frame'
import { normalizeApiError } from '@/lib/api'
import { formatFeeSummary, formatMoneyAmount } from '@/lib/catalog-helpers'
import { cn } from '@/lib/cn'
import { formatDateId } from '@/lib/format'

import { ServiceEditorForm } from './service-editor-form'

type EditorMode =
  | { readonly kind: 'list' }
  | { readonly kind: 'create' }
  | { readonly kind: 'edit'; readonly serviceId: string }

interface IntakeBadgeInfo {
  readonly dotClass: string
  readonly label: string
  readonly pillClass: string
}

function getServiceIntakeBadge(service: Service, workspaceIntakeOpen: boolean): IntakeBadgeInfo {
  if (service.archivedAt !== null) {
    return {
      dotClass: 'bg-ink-muted',
      label: 'Diarsipkan',
      pillClass: 'border-border-strong bg-surface-card/90 text-ink-secondary',
    }
  }
  if (workspaceIntakeOpen && service.intakeOpen) {
    return {
      dotClass: 'bg-feedback-success-icon',
      label: 'Penerimaan dibuka',
      pillClass:
        'border-feedback-success-border bg-feedback-success-bg/95 text-feedback-success-fg',
    }
  }
  return {
    dotClass: 'bg-feedback-warning-icon',
    label: service.intakeOpen ? 'Tertutup secara global' : 'Penerimaan ditutup',
    pillClass: 'border-feedback-warning-border bg-feedback-warning-bg/95 text-feedback-warning-fg',
  }
}

interface ServiceCatalogCardProps {
  readonly designerSlug: string
  readonly onArchiveRequest: (service: Service) => void
  readonly onEdit: (service: Service) => void
  readonly service: Service
  readonly workspaceIntakeOpen: boolean
}

function ServiceCatalogCard({
  designerSlug,
  onArchiveRequest,
  onEdit,
  service,
  workspaceIntakeOpen,
}: ServiceCatalogCardProps) {
  const isArchived = service.archivedAt !== null
  const badge = getServiceIntakeBadge(service, workspaceIntakeOpen)
  const coverSample = service.samples[0]

  return (
    <Card className="flex flex-col overflow-hidden" padding="none">
      <div className="bg-surface-subtle relative aspect-16/9 w-full overflow-hidden">
        {coverSample ? (
          // eslint-disable-next-line @next/next/no-img-element -- Presigned R2 and data URLs cannot be statically optimized by next/image
          <img
            alt={`Sampul contoh karya ${service.title}`}
            className="size-full object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
            src={coverSample.url}
          />
        ) : (
          <div className="text-ink-muted flex size-full flex-col items-center justify-center gap-1.5 text-xs">
            <ImageIcon aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
            <span>Belum ada contoh karya</span>
          </div>
        )}

        <div className="absolute top-3 right-3">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium shadow-xs backdrop-blur-xs',
              badge.pillClass,
            )}
          >
            <span aria-hidden="true" className={cn('size-1.5 rounded-full', badge.dotClass)} />
            {badge.label}
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col p-5">
        <CardHeader>
          <CardTitle className="min-w-0">{service.title}</CardTitle>
          <p className="text-ink-muted truncate font-mono text-xs">/{service.slug}</p>
        </CardHeader>

        <CardContent className="mt-3 flex-1 space-y-3">
          <p className="text-ink-secondary line-clamp-2 text-sm leading-relaxed">
            {service.description}
          </p>

          <dl className="border-border-subtle bg-surface-subtle/50 grid grid-cols-2 gap-3 rounded-lg border p-3 text-xs">
            <div>
              <dt className="text-ink-muted">Mulai dari</dt>
              <dd className="text-ink-primary mt-0.5 font-semibold tabular-nums">
                {formatMoneyAmount(service.basePrice, service.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">Estimasi</dt>
              <dd className="text-ink-primary mt-0.5 flex items-center gap-1 font-medium tabular-nums">
                <Clock aria-hidden="true" className="text-ink-muted size-3.5 shrink-0" />
                {service.estimatedTurnaroundDays} hari kerja
              </dd>
            </div>
          </dl>

          <div className="text-ink-muted flex flex-wrap items-center gap-2 text-xs">
            <span className="border-border-subtle bg-surface-subtle rounded-md border px-2 py-0.5">
              {service.policySelection.source === 'workspaceDefault'
                ? 'Aturan bawaan'
                : 'Aturan khusus'}
            </span>
            <span className="border-border-subtle bg-surface-subtle rounded-md border px-2 py-0.5">
              Komersial: {formatFeeSummary(service.commercialUsageFee, service.currency)}
            </span>
            <span className="border-border-subtle bg-surface-subtle rounded-md border px-2 py-0.5 tabular-nums">
              {service.samples.length} contoh karya
            </span>
          </div>

          {service.archivedAt ? (
            <p className="text-ink-muted text-xs">
              Diarsipkan pada {formatDateId(service.archivedAt)}
            </p>
          ) : null}
        </CardContent>

        <CardFooter className="mt-4 justify-between pt-3">
          {isArchived ? (
            <span className="text-ink-muted text-xs">Tidak tampil di publik</span>
          ) : (
            <Link
              className="text-brand-primary focus-visible:outline-ring-focus inline-flex items-center gap-1 rounded-xs text-xs font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
              href={`/designers/${designerSlug}/services/${service.slug}`}
            >
              <span>Halaman publik</span>
              <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            </Link>
          )}

          <div className="flex items-center gap-1.5">
            {isArchived ? null : (
              <Button
                aria-label={`Arsipkan layanan ${service.title}`}
                size="sm"
                variant="ghost"
                onClick={() => onArchiveRequest(service)}
                leftIcon={
                  <Archive aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                }
              >
                Arsipkan
              </Button>
            )}

            <Button
              size="sm"
              variant="outline"
              onClick={() => onEdit(service)}
              leftIcon={
                <Pencil aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              }
            >
              {isArchived ? 'Lihat detail' : 'Ubah'}
            </Button>
          </div>
        </CardFooter>
      </div>
    </Card>
  )
}

interface ServiceCatalogTabsProps {
  readonly activeServices: readonly Service[]
  readonly activeTab: string
  readonly archivedServices: readonly Service[]
  readonly designerSlug: string
  readonly onArchiveRequest: (service: Service) => void
  readonly onCreate: () => void
  readonly onEdit: (service: Service) => void
  readonly onTabChange: (tab: string) => void
  readonly workspaceIntakeOpen: boolean
}

function ServiceCatalogTabs({
  activeServices,
  activeTab,
  archivedServices,
  designerSlug,
  onArchiveRequest,
  onCreate,
  onEdit,
  onTabChange,
  workspaceIntakeOpen,
}: ServiceCatalogTabsProps) {
  return (
    <Tabs value={activeTab} onValueChange={onTabChange}>
      <TabsList aria-label="Filter status katalog layanan">
        <TabsTrigger
          value="active"
          badge={
            <span className="bg-surface-muted text-ink-secondary inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums">
              {activeServices.length}
            </span>
          }
        >
          Aktif
        </TabsTrigger>
        <TabsTrigger
          value="archived"
          badge={
            <span className="bg-surface-muted text-ink-secondary inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums">
              {archivedServices.length}
            </span>
          }
        >
          Diarsipkan
        </TabsTrigger>
      </TabsList>

      <TabsContent value="active">
        {activeServices.length === 0 ? (
          <EmptyState
            description="Buat layanan pertama Anda untuk menampilkan paket karya, harga mulai, dan aturan layanan pada halaman QR publik."
            icon={<Briefcase aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
            title="Belum ada layanan aktif"
            action={
              <Button
                onClick={onCreate}
                leftIcon={
                  <Plus aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                }
              >
                Tambah layanan pertama
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {activeServices.map(service => (
              <ServiceCatalogCard
                key={service.id}
                designerSlug={designerSlug}
                service={service}
                workspaceIntakeOpen={workspaceIntakeOpen}
                onArchiveRequest={onArchiveRequest}
                onEdit={onEdit}
              />
            ))}
          </div>
        )}
      </TabsContent>

      <TabsContent value="archived">
        {archivedServices.length === 0 ? (
          <EmptyState
            compact
            description="Layanan yang Anda arsipkan akan tersimpan di sini sebagai referensi riwayat tanpa muncul di halaman katalog publik."
            icon={<Archive aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
            title="Belum ada layanan yang diarsipkan"
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {archivedServices.map(service => (
              <ServiceCatalogCard
                key={service.id}
                designerSlug={designerSlug}
                service={service}
                workspaceIntakeOpen={workspaceIntakeOpen}
                onArchiveRequest={onArchiveRequest}
                onEdit={onEdit}
              />
            ))}
          </div>
        )}
      </TabsContent>
    </Tabs>
  )
}

function getEditorTitle(mode: EditorMode, editingService: Service | null): string {
  if (mode.kind === 'create') {
    return 'Buat Layanan Baru'
  }
  if (editingService?.archivedAt) {
    return `Detail Layanan Arsip: ${editingService.title}`
  }
  return `Ubah Layanan: ${editingService?.title ?? ''}`
}

export function ServiceCatalogView() {
  const { api, workspace } = useWorkspace()
  const { toast } = useToast()

  const [services, setServices] = useState<Service[]>([])
  const [loading, setLoading] = useState(true)
  const [reloadCount, setReloadCount] = useState(0)
  const [loadError, setLoadError] = useState<{
    code: string
    message: string
    title: string
  } | null>(null)
  const [activeTab, setActiveTab] = useState('active')
  const [editorMode, setEditorMode] = useState<EditorMode>({ kind: 'list' })
  const [archiveTarget, setArchiveTarget] = useState<Service | null>(null)
  const [archiving, setArchiving] = useState(false)
  const listVersionRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    const capturedVersion = listVersionRef.current

    async function fetchServices() {
      try {
        const response = await api.listServices()
        if (!cancelled && capturedVersion === listVersionRef.current) {
          setServices([...response.services])
          setLoadError(null)
          setLoading(false)
        }
      } catch (error) {
        if (cancelled || capturedVersion !== listVersionRef.current) {
          return
        }
        const normalized = normalizeApiError(error, 'service')
        setLoadError({
          code: normalized.code,
          message: normalized.message,
          title: normalized.title,
        })
        setLoading(false)
      }
    }

    void fetchServices()
    return () => {
      cancelled = true
    }
  }, [api, reloadCount])

  const activeServices = useMemo(
    () => services.filter(service => service.archivedAt === null),
    [services],
  )
  const archivedServices = useMemo(
    () => services.filter(service => service.archivedAt !== null),
    [services],
  )

  const editingService = useMemo(() => {
    if (editorMode.kind !== 'edit') {
      return null
    }
    return services.find(item => item.id === editorMode.serviceId) ?? null
  }, [editorMode, services])

  function handleServiceSaved(saved: Service, isNew: boolean) {
    listVersionRef.current += 1
    setLoading(false)
    setLoadError(null)
    setServices(prev => {
      const exists = prev.some(item => item.id === saved.id)
      if (exists) {
        return prev.map(item => (item.id === saved.id ? saved : item))
      }
      return [saved, ...prev]
    })

    if (isNew) {
      setEditorMode({ kind: 'edit', serviceId: saved.id })
    }
  }

  async function handleConfirmArchive() {
    if (!archiveTarget) {
      return
    }
    setArchiving(true)
    try {
      await api.archiveService(archiveTarget.id)
      listVersionRef.current += 1
      const archivedAt = new Date().toISOString()
      setServices(prev =>
        prev.map(item =>
          item.id === archiveTarget.id ? { ...item, archivedAt, intakeOpen: false } : item,
        ),
      )
      toast({
        description: `"${archiveTarget.title}" telah dipindahkan ke tab Diarsipkan dan tidak lagi tampil di katalog publik.`,
        title: 'Layanan diarsipkan',
        variant: 'info',
      })
      setArchiveTarget(null)
    } catch (error) {
      const normalized = normalizeApiError(error, 'service')
      toast({
        description: normalized.message,
        title: normalized.title,
        variant: 'danger',
      })
    } finally {
      setArchiving(false)
    }
  }

  if (editorMode.kind === 'create' || editorMode.kind === 'edit') {
    return (
      <WorkspaceFrame
        activeSection="services"
        pageDescription="Atur harga dasar, biaya tambahan, aturan layanan, milestone bawaan, pertanyaan brief, dan contoh karya publik."
        pageTitle={getEditorTitle(editorMode, editingService)}
      >
        <ServiceEditorForm
          key={editorMode.kind === 'edit' ? editorMode.serviceId : 'new-service'}
          api={api}
          service={editorMode.kind === 'edit' ? editingService : null}
          workspace={workspace}
          onBack={() => setEditorMode({ kind: 'list' })}
          onSaved={handleServiceSaved}
        />
      </WorkspaceFrame>
    )
  }

  return (
    <WorkspaceFrame
      activeSection="services"
      pageDescription="Kelola layanan yang ditawarkan pada halaman katalog publik Anda, lengkap dengan tarif, aturan revisi, pertanyaan brief, dan contoh karya."
      pageTitle="Katalog Layanan"
      headerActions={
        <>
          <Link
            className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
            href={`/designers/${workspace.designerSlug}`}
          >
            <span>Lihat katalog publik</span>
            <ExternalLink aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          </Link>
          <Button
            disabled={loading}
            leftIcon={<Plus aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
            onClick={() => setEditorMode({ kind: 'create' })}
          >
            Tambah layanan
          </Button>
        </>
      }
    >
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : loadError ? (
        <ErrorState
          description={loadError.message}
          errorCode={loadError.code}
          title={loadError.title}
          onRetry={() => {
            setLoading(true)
            setLoadError(null)
            setReloadCount(count => count + 1)
          }}
        />
      ) : (
        <ServiceCatalogTabs
          activeServices={activeServices}
          activeTab={activeTab}
          archivedServices={archivedServices}
          designerSlug={workspace.designerSlug}
          workspaceIntakeOpen={workspace.intakeOpen}
          onArchiveRequest={setArchiveTarget}
          onCreate={() => setEditorMode({ kind: 'create' })}
          onEdit={selected => setEditorMode({ kind: 'edit', serviceId: selected.id })}
          onTabChange={setActiveTab}
        />
      )}

      <ConfirmDialog
        cancelLabel="Batal"
        confirmLabel="Arsipkan layanan"
        confirmVariant="danger"
        description="Layanan yang diarsipkan langsung disembunyikan dari halaman katalog publik dan tidak dapat menerima brief baru."
        loading={archiving}
        open={archiveTarget !== null}
        title={archiveTarget ? `Arsipkan "${archiveTarget.title}"?` : 'Arsipkan layanan?'}
        onClose={() => setArchiveTarget(null)}
        onConfirm={() => {
          void handleConfirmArchive()
        }}
        details={
          <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
            Komisi, proposal, dan proyek yang sudah terhubung dengan layanan ini tetap tersimpan
            utuh sebagai riwayat kerja Anda.
          </p>
        }
      />
    </WorkspaceFrame>
  )
}
