import type { ApiTransport } from './transport'
import type {
  DesignerCredentials,
  DesignerSession,
  PresignedUpload,
  PublicService,
  PublicServiceList,
  PublicServiceSummary,
  Service,
  ServiceCreate,
  ServiceList,
  ServicePatch,
  ServicePolicy,
  ServiceSample,
  ServiceSampleContentType,
  ServiceSampleUpload,
  Workspace,
  WorkspacePatch,
} from './types'

import {
  isValidSlug,
  validateAddOns,
  validateBriefQuestions,
  validateCalendarExceptions,
  validateServicePolicy,
  validateWorkingHours,
} from '@/lib/catalog-helpers'
import { MAX_ATTACHMENT_SIZE_BYTES } from '@/lib/file-validation'

import { ApiError } from './problem'

export const MOCK_DESIGNER_EMAIL = 'demo@beresin.app'
export const MOCK_DESIGNER_PASSWORD = 'demo-beresin-password'
export const MOCK_RATE_LIMIT_EMAIL = 'ratelimit@beresin.app'
export const MOCK_DESIGNER_SLUG = 'demo-studio'

const MOCK_SESSION_STORAGE_KEY = 'beresin.mock.designer_session'

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function createSampleSvgDataUrl(title: string, subtitle: string, accentHex: string): string {
  const safeTitle = escapeXml(title)
  const safeSubtitle = escapeXml(subtitle)
  const safeAccent = escapeXml(accentHex)
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520" role="img">',
    `<rect width="800" height="520" fill="${safeAccent}" fill-opacity="0.12"/>`,
    `<rect x="36" y="36" width="728" height="448" rx="28" fill="#ffffff" stroke="${safeAccent}" stroke-opacity="0.35" stroke-width="3"/>`,
    `<circle cx="132" cy="148" r="56" fill="${safeAccent}" fill-opacity="0.22"/>`,
    `<circle cx="672" cy="380" r="88" fill="${safeAccent}" fill-opacity="0.16"/>`,
    `<rect x="96" y="246" width="380" height="24" rx="12" fill="${safeAccent}" fill-opacity="0.85"/>`,
    `<rect x="96" y="292" width="520" height="16" rx="8" fill="#94a3b8" fill-opacity="0.5"/>`,
    `<rect x="96" y="324" width="440" height="16" rx="8" fill="#94a3b8" fill-opacity="0.35"/>`,
    `<text x="96" y="138" font-family="system-ui, sans-serif" font-size="28" font-weight="700" fill="#0f172a">${safeTitle}</text>`,
    `<text x="96" y="176" font-family="system-ui, sans-serif" font-size="18" fill="#475569">${safeSubtitle}</text>`,
    '</svg>',
  ].join('')

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const DEFAULT_SESSION: DesignerSession = {
  designerId: '10000000-0000-4000-8000-000000000000',
  email: MOCK_DESIGNER_EMAIL,
  workspaceId: '10000000-0000-4000-8000-000000000001',
}

function createInitialWorkspace(): Workspace {
  return {
    id: DEFAULT_SESSION.workspaceId,
    calendarExceptions: [],
    capacitySoftLimit: 2,
    currency: 'IDR',
    designerSlug: MOCK_DESIGNER_SLUG,
    intakeOpen: true,
    timeZone: 'Asia/Jakarta',
    defaultServicePolicy: {
      extraRevisionPrice: 75_000,
      includedRevisions: 2,
      terms:
        'Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien.',
    },
    workingHours: [
      { dayOfWeek: 'monday', endTime: '17:00', startTime: '09:00' },
      { dayOfWeek: 'tuesday', endTime: '17:00', startTime: '09:00' },
      { dayOfWeek: 'wednesday', endTime: '17:00', startTime: '09:00' },
      { dayOfWeek: 'thursday', endTime: '17:00', startTime: '09:00' },
      { dayOfWeek: 'friday', endTime: '17:00', startTime: '09:00' },
    ],
  }
}

function createInitialServices(): Service[] {
  return [
    {
      id: '11000000-0000-4000-8000-000000000001',
      addOns: [{ key: 'latar-detail', label: 'Latar ilustrasi detail', price: 120_000 }],
      archivedAt: null,
      basePrice: 350_000,
      commercialUsageFee: { type: 'fixed', amount: 200_000 },
      currency: 'IDR',
      defaultMilestoneLabels: ['Sketsa', 'Pewarnaan', 'Penyerahan'],
      estimatedTurnaroundDays: 5,
      intakeOpen: true,
      policySelection: { source: 'workspaceDefault' },
      rushFee: { type: 'percentage', basisPoints: 2000 },
      slug: 'ilustrasi-avatar',
      title: 'Ilustrasi Avatar Karakter',
      briefQuestions: [
        {
          key: 'tujuan-penggunaan',
          type: 'single_choice',
          options: ['Pribadi', 'Komersial'],
          prompt: 'Apakah ilustrasi ini untuk penggunaan pribadi atau komersial?',
          required: true,
        },
      ],
      description:
        'Ilustrasi setengah badan satu karakter bergaya editorial untuk avatar pribadi atau profil kreator.',
      samples: [
        {
          id: '12000000-0000-4000-8000-000000000001',
          contentType: 'image/png',
          fileName: 'avatar-editorial-01.png',
          sizeBytes: 428_000,
          url: createSampleSvgDataUrl(
            'Avatar Editorial 01',
            'Contoh gaya warna pastel & garis bersih',
            '#2563eb',
          ),
        },
        {
          id: '12000000-0000-4000-8000-000000000002',
          contentType: 'image/webp',
          fileName: 'avatar-editorial-02.webp',
          sizeBytes: 312_000,
          url: createSampleSvgDataUrl(
            'Avatar Editorial 02',
            'Variasi pencahayaan hangat untuk profil kreator',
            '#14b8a6',
          ),
        },
      ],
    },
    {
      id: '11000000-0000-4000-8000-000000000002',
      addOns: [{ key: 'format-media-sosial', label: 'Format media sosial', price: 150_000 }],
      archivedAt: null,
      basePrice: 800_000,
      commercialUsageFee: { type: 'percentage', basisPoints: 3000 },
      currency: 'IDR',
      defaultMilestoneLabels: ['Konsep maskot', 'Sketsa', 'Pewarnaan', 'Penyerahan'],
      estimatedTurnaroundDays: 10,
      intakeOpen: true,
      rushFee: { type: 'percentage', basisPoints: 2000 },
      slug: 'ilustrasi-maskot',
      title: 'Ilustrasi Maskot Brand',
      briefQuestions: [
        {
          key: 'kanal-promosi',
          type: 'short_text',
          prompt: 'Di kanal apa saja maskot akan digunakan?',
          required: false,
        },
      ],
      description:
        'Perancangan maskot karakter orisinal untuk identitas kedai, UMKM, dan kampanye digital.',
      policySelection: {
        source: 'serviceSpecific',
        policy: {
          extraRevisionPrice: 150_000,
          includedRevisions: 2,
          terms:
            'Hak pakai komersial wajib dijelaskan ruang lingkup kanalnya sebelum Proposal dikirim. Berkas sumber berlapis tidak termasuk.',
        },
      },
      samples: [
        {
          id: '12000000-0000-4000-8000-000000000003',
          contentType: 'image/png',
          fileName: 'maskot-kedai-kopi.png',
          sizeBytes: 615_000,
          url: createSampleSvgDataUrl(
            'Maskot Kedai Kopi',
            'Pose utama dan panduan ekspresi merek',
            '#0f766e',
          ),
        },
      ],
    },
    {
      id: '11000000-0000-4000-8000-000000000003',
      archivedAt: null,
      basePrice: 1_200_000,
      commercialUsageFee: { type: 'fixed', amount: 400_000 },
      currency: 'IDR',
      defaultMilestoneLabels: ['Arahan visual', 'Tata letak', 'Finalisasi cetak'],
      estimatedTurnaroundDays: 7,
      intakeOpen: false,
      policySelection: { source: 'workspaceDefault' },
      rushFee: { type: 'fixed', amount: 250_000 },
      slug: 'poster-acara',
      title: 'Desain Poster & Key Visual Acara',
      addOns: [
        { key: 'adaptasi-cetak-a2', label: 'Adaptasi cetak ukuran A2 (CMYK)', price: 250_000 },
      ],
      briefQuestions: [
        {
          key: 'format-tayang',
          type: 'single_choice',
          options: ['Digital saja', 'Digital dan cetak'],
          prompt: 'Format utama poster yang dibutuhkan?',
          required: true,
        },
      ],
      description:
        'Poster utama dan key visual acara komunitas, pameran, atau peluncuran produk siap tayang.',
      samples: [
        {
          id: '12000000-0000-4000-8000-000000000004',
          contentType: 'image/jpeg',
          fileName: 'poster-pameran-seni.jpg',
          sizeBytes: 842_000,
          url: createSampleSvgDataUrl(
            'Poster Pameran Komunitas',
            'Tata letak tipografi utama & rasio cetak A2',
            '#1d4ed8',
          ),
        },
      ],
    },
    {
      id: '11000000-0000-4000-8000-000000000004',
      addOns: [],
      archivedAt: '2026-11-10T09:00:00Z',
      basePrice: 275_000,
      briefQuestions: [],
      commercialUsageFee: { type: 'fixed', amount: 150_000 },
      currency: 'IDR',
      defaultMilestoneLabels: ['Sketsa', 'Finalisasi'],
      description: 'Paket enam stiker ekspresi untuk aplikasi pesan instan dan komunitas.',
      estimatedTurnaroundDays: 4,
      intakeOpen: false,
      policySelection: { source: 'workspaceDefault' },
      rushFee: null,
      samples: [],
      slug: 'paket-stiker-komunitas',
      title: 'Paket Stiker Komunitas (Arsip)',
    },
  ]
}

interface PendingSampleUpload {
  completed: boolean
  readonly contentType: ServiceSampleContentType
  readonly fileId: string
  readonly fileName: string
  readonly serviceId: string
  readonly sizeBytes: number
  url: string
}

export interface MockApiTransportOptions {
  readonly initiallyAuthenticated?: boolean
  readonly persistSession?: boolean
}

function generateMockUuid(sequence: number): string {
  const hex = sequence.toString(16).padStart(12, '0')
  return `13000000-0000-4000-8000-${hex}`
}

function readPersistedAuth(): boolean {
  if (typeof globalThis.window === 'undefined') {
    return false
  }
  try {
    return globalThis.window.sessionStorage.getItem(MOCK_SESSION_STORAGE_KEY) === 'active'
  } catch {
    return false
  }
}

function writePersistedAuth(active: boolean): void {
  if (typeof globalThis.window === 'undefined') {
    return
  }
  try {
    if (active) {
      globalThis.window.sessionStorage.setItem(MOCK_SESSION_STORAGE_KEY, 'active')
    } else {
      globalThis.window.sessionStorage.removeItem(MOCK_SESSION_STORAGE_KEY)
    }
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

function fileToPreviewUrl(file: Blob | File, fileName: string): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise(resolve => {
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result)
        } else {
          resolve(createSampleSvgDataUrl(fileName, 'Pratinjau contoh karya', '#2563eb'))
        }
      }
      reader.onerror = () => {
        resolve(createSampleSvgDataUrl(fileName, 'Pratinjau contoh karya', '#2563eb'))
      }
      reader.readAsDataURL(file)
    })
  }
  return Promise.resolve(createSampleSvgDataUrl(fileName, 'Pratinjau contoh karya', '#2563eb'))
}

function toPointer(path: string): string {
  return `/${path.split('.').join('/')}`
}

interface MockServiceFieldInput {
  readonly addOns?: Service['addOns']
  readonly basePrice?: number
  readonly briefQuestions?: Service['briefQuestions']
  readonly description?: string
  readonly estimatedTurnaroundDays?: number
  readonly policySelection?: Service['policySelection']
  readonly slug?: string
  readonly title?: string
}

function validateServiceSlug(
  slug: string | undefined,
  existingServices: readonly Service[],
  ignoreServiceId: string | undefined,
  fieldErrors: { message: string; pointer: string }[],
): void {
  if (slug === undefined) {
    return
  }
  if (!isValidSlug(slug)) {
    fieldErrors.push({
      message: 'Slug layanan harus menggunakan huruf kecil, angka, dan tanda hubung.',
      pointer: '/slug',
    })
    return
  }
  const duplicate = existingServices.some(
    service => service.slug === slug && service.id !== ignoreServiceId,
  )
  if (duplicate) {
    throw new ApiError({
      code: 'service_slug_conflict',
      detail: 'Slug layanan sudah digunakan di ruang kerja ini.',
      status: 409,
      title: 'Conflict',
    })
  }
}

function collectServiceCollectionErrors(
  fields: MockServiceFieldInput,
  fieldErrors: { message: string; pointer: string }[],
): void {
  if (fields.addOns) {
    for (const issue of validateAddOns(fields.addOns)) {
      fieldErrors.push({ message: issue.message, pointer: toPointer(issue.path) })
    }
  }
  if (fields.briefQuestions) {
    for (const issue of validateBriefQuestions(fields.briefQuestions)) {
      fieldErrors.push({ message: issue.message, pointer: toPointer(issue.path) })
    }
  }
  if (fields.policySelection?.source === 'serviceSpecific') {
    for (const issue of validateServicePolicy(
      fields.policySelection.policy,
      'policySelection.policy',
    )) {
      fieldErrors.push({ message: issue.message, pointer: toPointer(issue.path) })
    }
  }
}

function assertValidServiceFields(
  fields: MockServiceFieldInput,
  existingServices: readonly Service[],
  ignoreServiceId?: string,
): void {
  const fieldErrors: { message: string; pointer: string }[] = []
  validateServiceSlug(fields.slug, existingServices, ignoreServiceId, fieldErrors)

  if (fields.title !== undefined && fields.title.trim().length === 0) {
    fieldErrors.push({ message: 'Judul layanan wajib diisi.', pointer: '/title' })
  }
  if (fields.description !== undefined && fields.description.trim().length === 0) {
    fieldErrors.push({ message: 'Deskripsi layanan wajib diisi.', pointer: '/description' })
  }
  if (
    fields.basePrice !== undefined &&
    (!Number.isInteger(fields.basePrice) || fields.basePrice < 0)
  ) {
    fieldErrors.push({
      message: 'Harga dasar harus berupa bilangan bulat >= 0.',
      pointer: '/basePrice',
    })
  }
  if (
    fields.estimatedTurnaroundDays !== undefined &&
    (!Number.isInteger(fields.estimatedTurnaroundDays) || fields.estimatedTurnaroundDays < 1)
  ) {
    fieldErrors.push({
      message: 'Estimasi waktu pengerjaan minimal 1 hari kerja.',
      pointer: '/estimatedTurnaroundDays',
    })
  }

  collectServiceCollectionErrors(fields, fieldErrors)

  if (fieldErrors.length > 0) {
    throw new ApiError({
      code: 'validation_failed',
      detail: fieldErrors[0]?.message,
      errors: fieldErrors,
      status: 422,
      title: 'Unprocessable Entity',
    })
  }
}

function collectWorkspaceCollectionErrors(
  patch: WorkspacePatch,
  fieldErrors: { message: string; pointer: string }[],
): void {
  if (patch.workingHours !== undefined) {
    for (const issue of validateWorkingHours(patch.workingHours)) {
      fieldErrors.push({ message: issue.message, pointer: toPointer(issue.path) })
    }
  }
  if (patch.calendarExceptions !== undefined) {
    for (const issue of validateCalendarExceptions(patch.calendarExceptions)) {
      fieldErrors.push({ message: issue.message, pointer: toPointer(issue.path) })
    }
  }
  if (patch.defaultServicePolicy !== undefined) {
    for (const issue of validateServicePolicy(patch.defaultServicePolicy, 'defaultServicePolicy')) {
      fieldErrors.push({ message: issue.message, pointer: toPointer(issue.path) })
    }
  }
}

function assertValidWorkspacePatch(patch: WorkspacePatch): void {
  const fieldErrors: { message: string; pointer: string }[] = []

  if (patch.currency !== undefined && !/^[A-Z]{3}$/.test(patch.currency)) {
    fieldErrors.push({
      message: 'Kode mata uang harus 3 huruf kapital ISO 4217 (mis. IDR).',
      pointer: '/currency',
    })
  }
  if (patch.timeZone !== undefined && patch.timeZone.trim().length === 0) {
    fieldErrors.push({ message: 'Zona waktu wajib diisi.', pointer: '/timeZone' })
  }
  if (
    patch.capacitySoftLimit !== undefined &&
    patch.capacitySoftLimit !== null &&
    (!Number.isInteger(patch.capacitySoftLimit) || patch.capacitySoftLimit < 1)
  ) {
    fieldErrors.push({
      message: 'Batas kapasitas lunak minimal 1 proyek atau nonaktifkan (null).',
      pointer: '/capacitySoftLimit',
    })
  }

  collectWorkspaceCollectionErrors(patch, fieldErrors)

  if (fieldErrors.length > 0) {
    throw new ApiError({
      code: 'validation_failed',
      detail: fieldErrors[0]?.message,
      errors: fieldErrors,
      status: 422,
      title: 'Unprocessable Entity',
    })
  }
}

function mergeWorkspacePatch(current: Workspace, patch: WorkspacePatch): Workspace {
  return {
    id: current.id,
    currency: patch.currency ?? current.currency,
    designerSlug: current.designerSlug,
    intakeOpen: patch.intakeOpen ?? current.intakeOpen,
    timeZone: patch.timeZone ?? current.timeZone,
    calendarExceptions:
      patch.calendarExceptions !== undefined
        ? structuredClone(patch.calendarExceptions)
        : current.calendarExceptions,
    capacitySoftLimit:
      patch.capacitySoftLimit !== undefined ? patch.capacitySoftLimit : current.capacitySoftLimit,
    defaultServicePolicy:
      patch.defaultServicePolicy !== undefined
        ? structuredClone(patch.defaultServicePolicy)
        : current.defaultServicePolicy,
    workingHours:
      patch.workingHours !== undefined ? structuredClone(patch.workingHours) : current.workingHours,
  }
}

function resolveUpdatedSamples(
  current: Service,
  sampleFileIds: readonly string[] | undefined,
  pendingUploads: ReadonlyMap<string, PendingSampleUpload>,
): readonly ServiceSample[] {
  if (sampleFileIds === undefined) {
    return current.samples
  }

  const seenIds = new Set<string>()
  const resolved: ServiceSample[] = []
  for (const fileId of sampleFileIds) {
    if (seenIds.has(fileId)) {
      throw new ApiError({
        code: 'validation_failed',
        detail: 'Daftar sampleFileIds tidak boleh mengandung ID duplikat.',
        errors: [{ message: 'ID contoh karya duplikat.', pointer: '/sampleFileIds' }],
        status: 422,
        title: 'Unprocessable Entity',
      })
    }
    seenIds.add(fileId)

    const existing = current.samples.find(sample => sample.id === fileId)
    if (existing) {
      resolved.push(existing)
      continue
    }

    const uploaded = pendingUploads.get(fileId)
    if (!uploaded || uploaded.serviceId !== current.id || !uploaded.completed) {
      throw new ApiError({
        code: 'upload_incomplete',
        detail: 'Berkas contoh karya belum selesai diunggah untuk layanan ini.',
        status: 422,
        title: 'Unprocessable Entity',
      })
    }

    resolved.push({
      id: uploaded.fileId,
      contentType: uploaded.contentType,
      fileName: uploaded.fileName,
      sizeBytes: uploaded.sizeBytes,
      url: uploaded.url,
    })
  }
  return resolved
}

function mergeServicePatch(
  current: Service,
  patch: ServicePatch,
  samples: readonly ServiceSample[],
): Service {
  return {
    id: current.id,
    addOns: patch.addOns !== undefined ? structuredClone(patch.addOns) : current.addOns,
    archivedAt: current.archivedAt,
    basePrice: patch.basePrice ?? current.basePrice,
    currency: current.currency,
    description: patch.description !== undefined ? patch.description.trim() : current.description,
    estimatedTurnaroundDays: patch.estimatedTurnaroundDays ?? current.estimatedTurnaroundDays,
    intakeOpen: patch.intakeOpen ?? current.intakeOpen,
    samples,
    slug: patch.slug !== undefined ? patch.slug.trim() : current.slug,
    title: patch.title !== undefined ? patch.title.trim() : current.title,
    briefQuestions:
      patch.briefQuestions !== undefined
        ? structuredClone(patch.briefQuestions)
        : current.briefQuestions,
    commercialUsageFee:
      patch.commercialUsageFee !== undefined
        ? structuredClone(patch.commercialUsageFee)
        : current.commercialUsageFee,
    defaultMilestoneLabels:
      patch.defaultMilestoneLabels !== undefined
        ? [...patch.defaultMilestoneLabels]
        : current.defaultMilestoneLabels,
    policySelection:
      patch.policySelection !== undefined
        ? structuredClone(patch.policySelection)
        : current.policySelection,
    rushFee:
      patch.rushFee !== undefined
        ? patch.rushFee
          ? structuredClone(patch.rushFee)
          : null
        : current.rushFee,
  }
}

export function createMockApiTransport(options: MockApiTransportOptions = {}): ApiTransport {
  const persistSession = options.persistSession ?? false
  let authenticated =
    options.initiallyAuthenticated ?? (persistSession ? readPersistedAuth() : false)
  let workspace: Workspace = createInitialWorkspace()
  let services: Service[] = createInitialServices()
  const pendingUploads = new Map<string, PendingSampleUpload>()
  let idCounter = 1

  function requireAuth(): void {
    if (!authenticated) {
      throw new ApiError({
        code: 'unauthorized',
        detail: 'Sesi desainer belum aktif.',
        status: 401,
        title: 'Unauthorized',
      })
    }
  }

  function resolveEffectivePolicy(service: Service): ServicePolicy {
    if (service.policySelection.source === 'serviceSpecific') {
      return structuredClone(service.policySelection.policy)
    }
    return structuredClone(workspace.defaultServicePolicy)
  }

  function toPublicSummary(service: Service): PublicServiceSummary {
    return {
      description: service.description,
      estimatedTurnaroundDays: service.estimatedTurnaroundDays,
      sampleUrls: service.samples.map(sample => sample.url),
      serviceIntakeOpen: service.intakeOpen,
      slug: service.slug,
      title: service.title,
      startingPrice: {
        amount: service.basePrice,
        currency: service.currency,
      },
    }
  }

  return {
    async getDesignerSession(): Promise<DesignerSession> {
      requireAuth()
      return structuredClone(DEFAULT_SESSION)
    },

    async signInDesigner(credentials: DesignerCredentials): Promise<DesignerSession> {
      const normalizedEmail = credentials.email.trim().toLowerCase()
      if (normalizedEmail === MOCK_RATE_LIMIT_EMAIL) {
        throw new ApiError({
          code: 'rate_limited',
          detail: 'Terlalu banyak percobaan masuk.',
          retryAfterSeconds: 30,
          status: 429,
          title: 'Too Many Requests',
        })
      }

      if (
        normalizedEmail !== MOCK_DESIGNER_EMAIL ||
        credentials.password !== MOCK_DESIGNER_PASSWORD
      ) {
        throw new ApiError({
          code: 'invalid_credentials',
          detail: 'Email atau kata sandi tidak valid.',
          status: 401,
          title: 'Unauthorized',
        })
      }

      authenticated = true
      if (persistSession) {
        writePersistedAuth(true)
      }
      return structuredClone(DEFAULT_SESSION)
    },

    async signOutDesigner(): Promise<void> {
      requireAuth()
      authenticated = false
      if (persistSession) {
        writePersistedAuth(false)
      }
    },

    async getWorkspace(): Promise<Workspace> {
      requireAuth()
      return structuredClone(workspace)
    },

    async updateWorkspace(patch: WorkspacePatch): Promise<Workspace> {
      requireAuth()
      assertValidWorkspacePatch(patch)

      workspace = mergeWorkspacePatch(workspace, patch)
      if (patch.currency !== undefined) {
        services = services.map(service => ({
          ...service,
          currency: workspace.currency,
        }))
      }

      return structuredClone(workspace)
    },

    async listServices(): Promise<ServiceList> {
      requireAuth()
      return { services: structuredClone(services) }
    },

    async getService(serviceId: string): Promise<Service> {
      requireAuth()
      const found = services.find(item => item.id === serviceId)
      if (!found) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Layanan tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      return structuredClone(found)
    },

    async createService(payload: ServiceCreate): Promise<Service> {
      requireAuth()
      assertValidServiceFields(payload, services)

      const created: Service = {
        id: generateMockUuid(idCounter++),
        addOns: structuredClone(payload.addOns ?? []),
        archivedAt: null,
        basePrice: payload.basePrice,
        briefQuestions: structuredClone(payload.briefQuestions ?? []),
        commercialUsageFee: structuredClone(payload.commercialUsageFee),
        currency: workspace.currency,
        defaultMilestoneLabels: [...(payload.defaultMilestoneLabels ?? [])],
        description: payload.description.trim(),
        estimatedTurnaroundDays: payload.estimatedTurnaroundDays,
        intakeOpen: payload.intakeOpen,
        policySelection: structuredClone(payload.policySelection),
        rushFee: payload.rushFee ? structuredClone(payload.rushFee) : null,
        samples: [],
        slug: payload.slug.trim(),
        title: payload.title.trim(),
      }

      services = [created, ...services]
      return structuredClone(created)
    },

    async updateService(serviceId: string, patch: ServicePatch): Promise<Service> {
      requireAuth()
      const current = services.find(item => item.id === serviceId)
      if (!current) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Layanan tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      if (current.archivedAt !== null) {
        throw new ApiError({
          code: 'service_archived',
          detail: 'Layanan yang sudah diarsipkan tidak dapat diubah.',
          status: 409,
          title: 'Conflict',
        })
      }

      assertValidServiceFields(patch, services, serviceId)
      const nextSamples = resolveUpdatedSamples(current, patch.sampleFileIds, pendingUploads)
      const updated = mergeServicePatch(current, patch, nextSamples)

      services = services.map(item => (item.id === serviceId ? updated : item))
      return structuredClone(updated)
    },

    async archiveService(serviceId: string): Promise<void> {
      requireAuth()
      const current = services.find(item => item.id === serviceId)
      if (!current) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Layanan tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      if (current.archivedAt !== null) {
        return
      }
      const archived: Service = {
        ...current,
        archivedAt: new Date().toISOString(),
        intakeOpen: false,
      }
      services = services.map(item => (item.id === serviceId ? archived : item))
    },

    async createServiceSampleUpload(
      serviceId: string,
      payload: ServiceSampleUpload,
    ): Promise<PresignedUpload> {
      requireAuth()
      const current = services.find(item => item.id === serviceId)
      if (!current) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Layanan tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      if (current.archivedAt !== null) {
        throw new ApiError({
          code: 'service_archived',
          detail: 'Layanan yang sudah diarsipkan tidak dapat menerima contoh karya baru.',
          status: 409,
          title: 'Conflict',
        })
      }

      const validContentTypes: readonly string[] = ['image/png', 'image/jpeg', 'image/webp']
      if (!validContentTypes.includes(payload.contentType)) {
        throw new ApiError({
          code: 'upload_invalid_media_type',
          detail: 'Format berkas contoh karya harus PNG, JPG, atau WebP.',
          status: 422,
          title: 'Unprocessable Entity',
          errors: [
            {
              message: 'Hanya gambar PNG, JPG, atau WebP yang diizinkan.',
              pointer: '/contentType',
            },
          ],
        })
      }
      if (
        !Number.isInteger(payload.sizeBytes) ||
        payload.sizeBytes < 1 ||
        payload.sizeBytes > MAX_ATTACHMENT_SIZE_BYTES
      ) {
        throw new ApiError({
          code: 'upload_too_large',
          detail: 'Ukuran berkas harus antara 1 B hingga 10 MB.',
          errors: [{ message: 'Ukuran maksimal 10 MB.', pointer: '/sizeBytes' }],
          status: 422,
          title: 'Unprocessable Entity',
        })
      }

      const fileId = generateMockUuid(1000 + idCounter++)
      pendingUploads.set(fileId, {
        completed: false,
        contentType: payload.contentType,
        fileId,
        fileName: payload.fileName,
        serviceId,
        sizeBytes: payload.sizeBytes,
        url: createSampleSvgDataUrl(payload.fileName, 'Contoh karya terunggah', '#2563eb'),
      })

      return {
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        fileId,
        url: `https://mock-r2.beresin.local/samples/${fileId}`,
        headers: {
          'Content-Type': payload.contentType,
          'X-Beresin-Mock-Upload': 'true',
        },
      }
    },

    async uploadFileToPresignedUrl(upload: PresignedUpload, file: Blob | File): Promise<void> {
      const pending = pendingUploads.get(upload.fileId)
      if (!pending) {
        throw new ApiError({
          code: 'storage_unavailable',
          detail: 'Reservasi unggahan tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }

      if (file.size !== pending.sizeBytes) {
        throw new ApiError({
          code: 'upload_incomplete',
          detail: 'Ukuran berkas yang diunggah tidak sesuai dengan reservasi.',
          status: 422,
          title: 'Unprocessable Entity',
        })
      }

      const normalizedType = file.type.trim().toLowerCase()
      if (normalizedType.length > 0 && normalizedType !== pending.contentType) {
        throw new ApiError({
          code: 'upload_invalid_media_type',
          detail: 'Tipe berkas yang diunggah tidak sesuai dengan reservasi.',
          status: 422,
          title: 'Unprocessable Entity',
        })
      }

      pending.url = await fileToPreviewUrl(file, pending.fileName)
      pending.completed = true
    },

    async listPublicServices(designerSlug: string): Promise<PublicServiceList> {
      if (designerSlug !== workspace.designerSlug) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Halaman desainer tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }

      const publicServices = services
        .filter(service => service.archivedAt === null)
        .map(toPublicSummary)

      return {
        services: publicServices,
        workspaceIntakeOpen: workspace.intakeOpen,
      }
    },

    async getPublicService(designerSlug: string, serviceSlug: string): Promise<PublicService> {
      if (designerSlug !== workspace.designerSlug) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Halaman desainer tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }

      const found = services.find(
        service => service.slug === serviceSlug && service.archivedAt === null,
      )
      if (!found) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Layanan tidak ditemukan atau sudah diarsipkan.',
          status: 404,
          title: 'Not Found',
        })
      }

      return {
        ...toPublicSummary(found),
        briefQuestions: structuredClone(found.briefQuestions),
        policySummary: resolveEffectivePolicy(found),
        workspaceIntakeOpen: workspace.intakeOpen,
      }
    },
  }
}
