import type { PendingBriefUpload } from './mock-guest-state'
import type { ActiveProjectDateWindow, MockDesignerCommissionRecord } from './mock-inbox-state'
import type { MockProjectRecord, PendingProjectUpload } from './mock-project-state'
import type { ApiTransport, RequestSignalOptions, SubmitBriefOptions } from './transport'
import type {
  AcceptFinalDelivery,
  AgentRun,
  ApplyRecommendation,
  BriefReceipt,
  BriefSubmission,
  BriefUploadReservation,
  ChangeOffer,
  ChangeOfferTerms,
  Clarification,
  ClarificationReply,
  CreateWorkVersion,
  CreateWorkVersionComment,
  DecideChangeOffer,
  DecideReview,
  DeclineProposalVersion,
  DemoLauncher,
  DesignerCommission,
  DesignerCredentials,
  DesignerSession,
  Draft,
  DraftWrite,
  FinalDeliveryAcceptance,
  GuestCommission,
  GuestVerification,
  GuestVerificationResendReceipt,
  Inbox,
  Milestone,
  PresignedDownload,
  PresignedUpload,
  Project,
  ProjectTracker,
  ProposalAcceptance,
  ProposalVersion,
  PublicService,
  PublicServiceList,
  PublicServiceSummary,
  Review,
  SendProposalVersion,
  Service,
  ServiceCreate,
  ServiceList,
  ServicePatch,
  ServicePolicy,
  ServiceSample,
  ServiceSampleContentType,
  ServiceSampleUpload,
  SubmitFinalDelivery,
  UpdateMilestoneStatus,
  UpdateProjectStatus,
  UploadFile,
  Workspace,
  WorkspacePatch,
  WorkVersion,
  WorkVersionComment,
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

import {
  applyClarificationReply,
  applyProposalAccept,
  applyProposalDecline,
  buildBriefUploadReservation,
  createInitialMockCommissions,
  createInitialMockTokens,
  createMockSvgDataUrl,
  expireActiveProposalIfNeeded,
  loadPersistedMockGuestState,
  MAGIC_LINK_TTL_MS,
  MOCK_EXPIRED_TOKEN,
  MOCK_RATE_LIMIT_COMMISSION_ID,
  MOCK_RATE_LIMIT_TOKEN,
  MOCK_USED_TOKEN,
  savePersistedMockGuestState,
  validateBriefSubmissionPayload,
  validateBriefUploadRequest,
} from './mock-guest-state'
import {
  applyMockRecommendation,
  buildInboxList,
  bypassMockClarification,
  closeMockCommission,
  createInitialMockInboxRecords,
  createNewMockInboxRecord,
  expireDesignerProposalsIfNeeded,
  pollMockAnalysis,
  saveMockDraft,
  sendMockProposalVersion,
  startMockRerunAnalysis,
  syncDesignerRecordToGuest,
  syncGuestAcceptToDesigner,
  syncGuestClarificationReplyToDesigner,
  syncGuestDeclineToDesigner,
} from './mock-inbox-state'
import {
  acceptMockFinalDelivery,
  buildGuestRecordFromProjectRecord,
  buildInboxRecordFromProjectRecord,
  buildMockProjectTracker,
  createInitialMockProjectRecords,
  createMockProjectReview,
  createMockProjectTokens,
  createMockWorkVersion,
  createMockWorkVersionComment,
  decideMockChangeOffer,
  decideMockProjectReview,
  findProjectFileMeta,
  reserveMockProjectUpload,
  sendMockChangeOffer,
  submitMockFinalDelivery,
  updateMockProjectMilestone,
  updateMockProjectStatus,
} from './mock-project-state'
import { ApiError } from './problem'

export const MOCK_DESIGNER_EMAIL = 'demo@beresin.app'
export const MOCK_DESIGNER_PASSWORD = 'demo-beresin-password'
export const MOCK_RATE_LIMIT_EMAIL = 'ratelimit@beresin.app'
export const MOCK_DESIGNER_SLUG = 'demo-studio'

const MOCK_SESSION_STORAGE_KEY = 'beresin.mock.designer_session'

function createSampleSvgDataUrl(title: string, subtitle: string, accentHex: string): string {
  return createMockSvgDataUrl(title, subtitle, accentHex)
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
  readonly initiallyVerifiedCommissionIds?: readonly string[]
  readonly now?: () => number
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
  const getNowMs = options.now ?? (() => Date.now())
  let authenticated =
    options.initiallyAuthenticated ?? (persistSession ? readPersistedAuth() : false)
  let workspace: Workspace = createInitialWorkspace()
  let services: Service[] = createInitialServices()
  const pendingUploads = new Map<string, PendingSampleUpload>()
  const pendingBriefUploads = new Map<string, PendingBriefUpload>()
  const pendingProjectUploads = new Map<string, PendingProjectUpload>()
  const initialGuestState = persistSession ? loadPersistedMockGuestState(getNowMs()) : null
  const commissions = initialGuestState?.commissions ?? createInitialMockCommissions(getNowMs())
  let inboxRecords: Map<string, MockDesignerCommissionRecord> | null = null
  let projectRecords: Map<string, MockProjectRecord> | null = null
  const deferredInboxRecords: MockDesignerCommissionRecord[] = []
  const magicTokens = initialGuestState?.magicTokens ?? createInitialMockTokens(getNowMs())

  function registerSeededProjectsInGuestStore(records: Map<string, MockProjectRecord>): void {
    for (const [projectId, record] of [...records.entries()]) {
      const existingGuest = commissions.get(record.project.commissionId)
      if (initialGuestState?.restoredFromStorage && existingGuest?.commission.project) {
        const mergedFileUrls = new Map(record.fileUrls)
        for (const [fileId, url] of existingGuest.fileUrls.entries()) {
          mergedFileUrls.set(fileId, url)
        }
        records.set(projectId, {
          ...record,
          fileUrls: mergedFileUrls,
          project: structuredClone(existingGuest.commission.project),
          agreement: existingGuest.commission.agreement
            ? structuredClone(existingGuest.commission.agreement)
            : record.agreement,
        })
      } else {
        commissions.set(
          record.project.commissionId,
          buildGuestRecordFromProjectRecord(record, existingGuest),
        )
      }
    }
  }

  function includeDynamicGuestProjects(records: Map<string, MockProjectRecord>): void {
    for (const guestRec of commissions.values()) {
      const proj = guestRec.commission.project
      const agr = guestRec.commission.agreement
      if (!proj || !agr || records.has(proj.id)) {
        continue
      }
      const matchingService = services.find(
        service => service.title === guestRec.commission.serviceTitle,
      )
      records.set(proj.id, {
        agreement: structuredClone(agr),
        clientEmail: guestRec.commission.brief.clientEmail,
        clientName: guestRec.commission.brief.clientName,
        fileUrls: new Map(guestRec.fileUrls),
        project: structuredClone(proj),
        serviceId: matchingService?.id ?? services[0]?.id ?? '11000000-0000-4000-8000-000000000001',
        serviceTitle: guestRec.commission.serviceTitle,
      })
    }
  }

  function getProjectRecords(): Map<string, MockProjectRecord> {
    if (!projectRecords) {
      const nowMs = getNowMs()
      projectRecords = createInitialMockProjectRecords(nowMs)

      for (const [token, tokenRec] of createMockProjectTokens(nowMs).entries()) {
        if (!magicTokens.has(token)) {
          magicTokens.set(token, tokenRec)
        }
      }

      registerSeededProjectsInGuestStore(projectRecords)
      includeDynamicGuestProjects(projectRecords)
    }
    return projectRecords
  }

  function findProjectByCommissionId(commissionId: string): MockProjectRecord | undefined {
    for (const record of getProjectRecords().values()) {
      if (record.project.commissionId === commissionId) {
        return record
      }
    }
    return undefined
  }

  function syncProjectIntoInboxRecord(
    records: Map<string, MockDesignerCommissionRecord>,
    projectRecord: MockProjectRecord,
  ): void {
    const commissionId = projectRecord.project.commissionId
    const existing = records.get(commissionId)
    if (!existing) {
      const persistedBrief = commissions.get(commissionId)?.commission.brief
      records.set(commissionId, buildInboxRecordFromProjectRecord(projectRecord, persistedBrief))
      return
    }
    existing.commission = {
      ...existing.commission,
      projectId: projectRecord.project.id,
      status: projectRecord.project.status === 'Completed' ? 'Completed' : 'Agreed',
    }
    for (const [fileId, url] of projectRecord.fileUrls.entries()) {
      existing.fileUrls.set(fileId, url)
    }
  }

  function syncProjectRecordToStores(record: MockProjectRecord): void {
    const commissionId = record.project.commissionId
    const existingGuest = commissions.get(commissionId)
    commissions.set(commissionId, buildGuestRecordFromProjectRecord(record, existingGuest))

    if (inboxRecords) {
      syncProjectIntoInboxRecord(inboxRecords, record)
    }

    persistGuestState()
  }

  function getInboxRecords(): Map<string, MockDesignerCommissionRecord> {
    if (!inboxRecords) {
      inboxRecords = createInitialMockInboxRecords(getNowMs())
      for (const deferred of deferredInboxRecords) {
        inboxRecords.set(deferred.commission.id, deferred)
      }
      deferredInboxRecords.length = 0

      for (const projectRecord of getProjectRecords().values()) {
        syncProjectIntoInboxRecord(inboxRecords, projectRecord)
      }
    }
    return inboxRecords
  }
  const verifiedCommissions = new Set<string>(
    options.initiallyVerifiedCommissionIds ??
      (initialGuestState ? [...initialGuestState.verifiedCommissions] : []),
  )
  const briefIdempotencyReceipts = new Map<
    string,
    { readonly payloadKey: string; readonly receipt: BriefReceipt }
  >()
  const uuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

  function checkBriefIdempotency(
    designerSlug: string,
    serviceSlug: string,
    payload: BriefSubmission,
    idempotencyKey: string | undefined,
  ): { readonly payloadKey?: string; readonly replayedReceipt?: BriefReceipt } {
    if (idempotencyKey === undefined) {
      return {}
    }
    if (!uuidV4Pattern.test(idempotencyKey)) {
      throw new ApiError({
        code: 'invalid_idempotency_key',
        detail: 'Idempotency-Key must be a randomly generated UUIDv4.',
        status: 400,
        title: 'Bad Request',
      })
    }
    const answers = (payload.answers ?? []).map(a => ({
      questionKey: a.questionKey,
      value: a.value,
    }))
    const attachments = (payload.attachments ?? []).map(claim => ({
      claimToken: claim.claimToken,
      fileId: claim.fileId,
    }))
    const budget = payload.budget
      ? { amount: payload.budget.amount, currency: payload.budget.currency }
      : null
    const payloadKey = JSON.stringify({
      answers,
      attachments,
      budget,
      clientEmail: payload.clientEmail,
      clientName: payload.clientName,
      description: payload.description,
      designerSlug,
      preferredDeadline: payload.preferredDeadline ?? null,
      serviceSlug,
    })
    const existing = briefIdempotencyReceipts.get(idempotencyKey)
    if (!existing) {
      return { payloadKey }
    }
    if (existing.payloadKey !== payloadKey) {
      throw new ApiError({
        code: 'idempotency_key_conflict',
        detail: 'This Idempotency-Key was already used for a different Brief submission.',
        status: 409,
        title: 'Conflict',
      })
    }
    return { payloadKey, replayedReceipt: structuredClone(existing.receipt) }
  }
  let idCounter = initialGuestState?.idCounter ?? 1
  let tokenCounter = initialGuestState?.tokenCounter ?? 1

  function persistGuestState(): void {
    if (!persistSession) {
      return
    }
    savePersistedMockGuestState({
      commissions,
      idCounter,
      magicTokens,
      tokenCounter,
      verifiedCommissions,
    })
  }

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

  function requireGuestSession(commissionId: string): void {
    if (!verifiedCommissions.has(commissionId)) {
      throw new ApiError({
        code: 'unauthorized',
        detail: 'Sesi verifikasi tamu diperlukan untuk mengakses komisi ini.',
        status: 401,
        title: 'Unauthorized',
      })
    }
  }

  function requireOpenPublicService(designerSlug: string, serviceSlug: string): Service {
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
    if (!workspace.intakeOpen) {
      throw new ApiError({
        code: 'workspace_intake_closed',
        detail: 'Penerimaan permintaan di ruang kerja desainer sedang ditutup.',
        status: 409,
        title: 'Conflict',
      })
    }
    if (!found.intakeOpen) {
      throw new ApiError({
        code: 'service_intake_closed',
        detail: 'Penerimaan brief untuk layanan ini sedang ditutup.',
        status: 409,
        title: 'Conflict',
      })
    }
    return found
  }

  function issueDemoToken(commissionId: string): string {
    const token = `demo-magic-${tokenCounter++}-${commissionId.slice(-6)}`
    magicTokens.set(token, {
      commissionId,
      expiresAt: new Date(getNowMs() + MAGIC_LINK_TTL_MS).toISOString(),
      token,
      used: false,
    })
    return token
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
      const pendingSample = pendingUploads.get(upload.fileId)
      const pendingBrief = pendingBriefUploads.get(upload.fileId)
      const pendingProject = pendingProjectUploads.get(upload.fileId)
      const pending = pendingSample ?? pendingBrief ?? pendingProject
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

      pending.url =
        pending.contentType === 'application/pdf'
          ? createSampleSvgDataUrl(pending.fileName, 'Lampiran PDF terunggah', '#0f766e')
          : await fileToPreviewUrl(file, pending.fileName)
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

    async createBriefUpload(
      designerSlug: string,
      serviceSlug: string,
      payload: UploadFile,
    ): Promise<BriefUploadReservation> {
      requireOpenPublicService(designerSlug, serviceSlug)
      validateBriefUploadRequest(payload)

      const nowMs = getNowMs()
      const fileId = generateMockUuid(2000 + idCounter++)
      const claimToken = `claim-${fileId.slice(-8)}-${tokenCounter++}`
      const reservation = buildBriefUploadReservation(
        fileId,
        claimToken,
        payload.contentType,
        nowMs,
      )

      pendingBriefUploads.set(fileId, {
        claimed: false,
        claimExpiresAt: reservation.claimExpiresAt,
        claimToken,
        completed: false,
        contentType: payload.contentType,
        fileId,
        fileName: payload.fileName,
        serviceSlug,
        sizeBytes: payload.sizeBytes,
        url: createSampleSvgDataUrl(payload.fileName, 'Lampiran referensi brief', '#2563eb'),
      })

      return reservation
    },

    async submitBrief(
      designerSlug: string,
      serviceSlug: string,
      payload: BriefSubmission,
      options?: SubmitBriefOptions,
    ): Promise<BriefReceipt> {
      const idempotencyKey = options?.idempotencyKey
      const { payloadKey, replayedReceipt } = checkBriefIdempotency(
        designerSlug,
        serviceSlug,
        payload,
        idempotencyKey,
      )
      if (replayedReceipt) {
        return replayedReceipt
      }

      const service = requireOpenPublicService(designerSlug, serviceSlug)
      const nowMs = getNowMs()
      const { answers, attachments, claimedUploads } = validateBriefSubmissionPayload(
        payload,
        service,
        workspace,
        pendingBriefUploads,
        nowMs,
      )

      const commissionId = generateMockUuid(3000 + idCounter++)
      const fileUrls = new Map<string, string>()
      for (const claimed of claimedUploads) {
        claimed.claimed = true
        fileUrls.set(claimed.fileId, claimed.url)
      }

      const commission: GuestCommission = {
        id: commissionId,
        serviceTitle: service.title,
        status: 'Open',
        brief: {
          answers,
          attachments,
          clientEmail: payload.clientEmail.trim(),
          clientName: payload.clientName.trim(),
          description: payload.description.trim(),
          submittedAt: new Date(nowMs).toISOString(),
          version: 1,
          ...(payload.preferredDeadline ? { preferredDeadline: payload.preferredDeadline } : {}),
          ...(payload.budget ? { budget: structuredClone(payload.budget) } : {}),
        },
      }

      commissions.set(commissionId, { commission, fileUrls })
      const nextInboxRecord = createNewMockInboxRecord(
        commissionId,
        service.id,
        service.title,
        structuredClone(commission.brief),
        new Map(fileUrls),
        generateMockUuid(3500 + idCounter++),
        nowMs,
        workspace.currency,
      )
      if (inboxRecords) {
        inboxRecords.set(commissionId, nextInboxRecord)
      } else {
        deferredInboxRecords.push(nextInboxRecord)
      }
      const token = issueDemoToken(commissionId)
      persistGuestState()

      const receipt: BriefReceipt = {
        commissionId,
        commissionUrl: `/commissions/${commissionId}`,
        demoVerificationUrl: `/commissions/${commissionId}/verify?token=${encodeURIComponent(token)}`,
      }
      if (idempotencyKey !== undefined && payloadKey !== undefined) {
        briefIdempotencyReceipts.set(idempotencyKey, {
          payloadKey,
          receipt: structuredClone(receipt),
        })
      }
      return receipt
    },

    async getDemoLauncher(): Promise<DemoLauncher> {
      const nextResetAt = new Date(getNowMs() + 24 * 60 * 60 * 1000).toISOString()
      return {
        clientUrl: `/designers/${workspace.designerSlug}`,
        designerUrl: '/demo?role=designer',
        nextResetAt,
      }
    },

    async startDemoDesignerSession(): Promise<void> {
      authenticated = true
      if (persistSession) {
        writePersistedAuth(true)
      }
    },

    async verifyGuestClient(commissionId: string, payload: GuestVerification): Promise<void> {
      getProjectRecords()
      const token = payload.token.trim()
      if (!token) {
        throw new ApiError({
          code: 'validation_failed',
          detail: 'Token verifikasi wajib disertakan.',
          errors: [{ message: 'Token verifikasi kosong.', pointer: '/token' }],
          status: 400,
          title: 'Bad Request',
        })
      }

      if (token === MOCK_RATE_LIMIT_TOKEN) {
        throw new ApiError({
          code: 'rate_limited',
          detail: 'Terlalu banyak percobaan verifikasi.',
          retryAfterSeconds: 30,
          status: 429,
          title: 'Too Many Requests',
        })
      }
      if (token === MOCK_EXPIRED_TOKEN) {
        throw new ApiError({
          code: 'token_expired',
          detail: 'Tautan verifikasi sudah kedaluwarsa.',
          status: 401,
          title: 'Unauthorized',
        })
      }
      if (token === MOCK_USED_TOKEN) {
        throw new ApiError({
          code: 'token_used',
          detail: 'Tautan verifikasi sudah pernah digunakan.',
          status: 401,
          title: 'Unauthorized',
        })
      }

      const record = magicTokens.get(token)
      if (!record || record.commissionId !== commissionId) {
        throw new ApiError({
          code: 'invalid_verification_token',
          detail: 'Tautan verifikasi tidak valid untuk komisi ini.',
          status: 401,
          title: 'Unauthorized',
        })
      }
      if (record.used) {
        throw new ApiError({
          code: 'token_used',
          detail: 'Tautan verifikasi hanya dapat digunakan satu kali.',
          status: 401,
          title: 'Unauthorized',
        })
      }
      if (Date.parse(record.expiresAt) <= getNowMs()) {
        throw new ApiError({
          code: 'token_expired',
          detail: 'Tautan verifikasi telah kedaluwarsa.',
          status: 401,
          title: 'Unauthorized',
        })
      }

      record.used = true
      verifiedCommissions.add(commissionId)
      persistGuestState()
    },

    async resendGuestVerification(commissionId: string): Promise<GuestVerificationResendReceipt> {
      getProjectRecords()
      if (commissionId === MOCK_RATE_LIMIT_COMMISSION_ID) {
        throw new ApiError({
          code: 'rate_limited',
          detail: 'Terlalu banyak permintaan kirim ulang tautan.',
          retryAfterSeconds: 30,
          status: 429,
          title: 'Too Many Requests',
        })
      }

      if (!commissions.has(commissionId)) {
        // Per contract: return 202 empty object without revealing whether ID exists
        return {}
      }

      const token = issueDemoToken(commissionId)
      persistGuestState()
      return {
        demoVerificationUrl: `/commissions/${commissionId}/verify?token=${encodeURIComponent(token)}`,
      }
    },

    async getGuestCommission(commissionId: string): Promise<GuestCommission> {
      getProjectRecords()
      requireGuestSession(commissionId)
      const record = commissions.get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Komisi tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }

      record.commission = expireActiveProposalIfNeeded(record.commission, getNowMs())
      return structuredClone(record.commission)
    },

    async getCommissionFileDownload(
      commissionId: string,
      fileId: string,
    ): Promise<PresignedDownload> {
      getProjectRecords()
      if (!authenticated && !verifiedCommissions.has(commissionId)) {
        throw new ApiError({
          code: 'unauthorized',
          detail: 'Akses terverifikasi diperlukan untuk mengunduh berkas privat.',
          status: 401,
          title: 'Unauthorized',
        })
      }

      const record = commissions.get(commissionId)
      const inboxRecord = authenticated ? getInboxRecords().get(commissionId) : undefined
      const projectRecord = findProjectByCommissionId(commissionId)
      const resolvedBrief = record?.commission.brief ?? inboxRecord?.commission.brief
      const resolvedProject = record?.commission.project ?? projectRecord?.project

      const fileMeta =
        resolvedBrief?.attachments.find(item => item.id === fileId) ??
        (resolvedProject ? findProjectFileMeta(resolvedProject, fileId) : undefined)
      const fileUrl =
        record?.fileUrls.get(fileId) ??
        projectRecord?.fileUrls.get(fileId) ??
        inboxRecord?.fileUrls.get(fileId)

      if (!fileMeta || !fileUrl) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Berkas lampiran tidak ditemukan pada komisi ini.',
          status: 404,
          title: 'Not Found',
        })
      }

      return {
        expiresAt: new Date(getNowMs() + 10 * 60 * 1000).toISOString(),
        url: fileUrl,
      }
    },

    async replyToCommissionClarification(
      commissionId: string,
      payload: ClarificationReply,
    ): Promise<Clarification> {
      requireGuestSession(commissionId)
      const record = commissions.get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Komisi tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }

      const { nextClarification, nextCommission } = applyClarificationReply(
        record.commission,
        payload,
        getNowMs(),
      )
      record.commission = nextCommission
      const designerRecord = getInboxRecords().get(commissionId)
      if (designerRecord) {
        syncGuestClarificationReplyToDesigner(
          designerRecord,
          nextClarification,
          getNowMs(),
          workspace.currency,
        )
      }
      persistGuestState()
      return structuredClone(nextClarification)
    },

    async declineProposalVersion(
      commissionId: string,
      proposalVersionId: string,
      payload: DeclineProposalVersion,
    ): Promise<ProposalVersion> {
      requireGuestSession(commissionId)
      const record = commissions.get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Komisi tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }

      const { declined, nextCommission } = applyProposalDecline(
        record.commission,
        proposalVersionId,
        payload,
        getNowMs(),
      )
      record.commission = nextCommission
      const designerRecord = getInboxRecords().get(commissionId)
      if (designerRecord) {
        syncGuestDeclineToDesigner(designerRecord, declined)
      }
      persistGuestState()
      return structuredClone(declined)
    },

    async acceptProposalVersion(
      commissionId: string,
      proposalVersionId: string,
    ): Promise<ProposalAcceptance> {
      requireGuestSession(commissionId)
      const record = commissions.get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Komisi tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }

      const { acceptance, nextCommission } = applyProposalAccept(
        record.commission,
        proposalVersionId,
        getNowMs(),
        () => generateMockUuid(4000 + idCounter++),
      )
      record.commission = nextCommission
      const designerRecord = getInboxRecords().get(commissionId)
      if (designerRecord) {
        syncGuestAcceptToDesigner(designerRecord, acceptance)
      }
      const projectsMap = getProjectRecords()
      if (!projectsMap.has(acceptance.project.id)) {
        const matchingService = services.find(
          service => service.title === nextCommission.serviceTitle,
        )
        projectsMap.set(acceptance.project.id, {
          agreement: structuredClone(acceptance.agreement),
          clientEmail: nextCommission.brief.clientEmail,
          clientName: nextCommission.brief.clientName,
          fileUrls: new Map(record.fileUrls),
          project: structuredClone(acceptance.project),
          serviceTitle: nextCommission.serviceTitle,
          serviceId:
            designerRecord?.commission.serviceId ??
            matchingService?.id ??
            '11000000-0000-4000-8000-000000000001',
        })
      }
      persistGuestState()
      return structuredClone(acceptance)
    },

    async listInboxCommissions(_options?: RequestSignalOptions): Promise<Inbox> {
      requireAuth()
      return buildInboxList(getInboxRecords(), getNowMs())
    },

    async getDesignerCommission(
      commissionId: string,
      _options?: RequestSignalOptions,
    ): Promise<DesignerCommission> {
      requireAuth()
      const record = getInboxRecords().get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Komisi tidak ditemukan di kotak masuk ruang kerja ini.',
          status: 404,
          title: 'Not Found',
        })
      }
      expireDesignerProposalsIfNeeded(record, getNowMs())
      return structuredClone(record.commission)
    },

    async getCommissionAnalysis(
      commissionId: string,
      _options?: RequestSignalOptions,
    ): Promise<AgentRun> {
      requireAuth()
      const record = getInboxRecords().get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Riwayat analisis tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      return pollMockAnalysis(record)
    },

    async rerunCommissionAnalysis(commissionId: string): Promise<AgentRun> {
      requireAuth()
      const record = getInboxRecords().get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Komisi tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      return startMockRerunAnalysis(
        record,
        generateMockUuid(5000 + idCounter++),
        getNowMs(),
        workspace.currency,
      )
    },

    async saveCommissionDraft(commissionId: string, payload: DraftWrite): Promise<Draft> {
      requireAuth()
      const record = getInboxRecords().get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Komisi tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      return saveMockDraft(record, payload, workspace)
    },

    async applyCommissionRecommendation(
      commissionId: string,
      payload: ApplyRecommendation,
    ): Promise<Draft> {
      requireAuth()
      const record = getInboxRecords().get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Komisi tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      return applyMockRecommendation(record, payload, workspace)
    },

    async closeCommission(commissionId: string): Promise<void> {
      requireAuth()
      const record = getInboxRecords().get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Komisi tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      closeMockCommission(record)
      const existingGuest = commissions.get(commissionId)
      commissions.set(commissionId, {
        commission: syncDesignerRecordToGuest(record.commission, existingGuest?.commission),
        fileUrls: existingGuest?.fileUrls ?? new Map(record.fileUrls),
      })
      persistGuestState()
    },

    async bypassCommissionClarification(commissionId: string): Promise<Clarification> {
      requireAuth()
      const record = getInboxRecords().get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Komisi tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      const bypassed = bypassMockClarification(record)
      const existingGuest = commissions.get(commissionId)
      commissions.set(commissionId, {
        commission: syncDesignerRecordToGuest(record.commission, existingGuest?.commission),
        fileUrls: existingGuest?.fileUrls ?? new Map(record.fileUrls),
      })
      persistGuestState()
      return bypassed
    },

    async sendProposalVersion(
      commissionId: string,
      payload: SendProposalVersion,
    ): Promise<ProposalVersion> {
      requireAuth()
      const allRecords = getInboxRecords()
      const record = allRecords.get(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Komisi tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      const activeProjectWindows = new Map<string, ActiveProjectDateWindow>()
      for (const projRecord of getProjectRecords().values()) {
        if (projRecord.project.status !== 'Completed') {
          activeProjectWindows.set(projRecord.project.commissionId, {
            deliveryDate: projRecord.project.currentTerms.deliveryDate,
            startDate: projRecord.project.currentTerms.startDate,
          })
        }
      }
      const sent = sendMockProposalVersion(
        record,
        payload,
        workspace,
        getNowMs(),
        () => generateMockUuid(6000 + idCounter++),
        allRecords,
        activeProjectWindows,
      )
      const existingGuest = commissions.get(commissionId)
      commissions.set(commissionId, {
        commission: syncDesignerRecordToGuest(record.commission, existingGuest?.commission),
        fileUrls: existingGuest?.fileUrls ?? new Map(record.fileUrls),
      })
      persistGuestState()
      return sent
    },

    async listDesignerProjects(_options?: RequestSignalOptions): Promise<ProjectTracker> {
      requireAuth()
      return buildMockProjectTracker(getProjectRecords())
    },

    async getDesignerProject(projectId: string, _options?: RequestSignalOptions): Promise<Project> {
      requireAuth()
      const record = getProjectRecords().get(projectId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek tidak ditemukan di ruang kerja ini.',
          status: 404,
          title: 'Not Found',
        })
      }
      return structuredClone(record.project)
    },

    async updateProjectStatus(projectId: string, payload: UpdateProjectStatus): Promise<Project> {
      requireAuth()
      const record = getProjectRecords().get(projectId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek tidak ditemukan di ruang kerja ini.',
          status: 404,
          title: 'Not Found',
        })
      }
      const updated = updateMockProjectStatus(record, payload)
      syncProjectRecordToStores(record)
      return updated
    },

    async updateProjectMilestone(
      projectId: string,
      milestoneId: string,
      payload: UpdateMilestoneStatus,
    ): Promise<Milestone> {
      requireAuth()
      const record = getProjectRecords().get(projectId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek tidak ditemukan di ruang kerja ini.',
          status: 404,
          title: 'Not Found',
        })
      }
      const updated = updateMockProjectMilestone(record, milestoneId, payload)
      syncProjectRecordToStores(record)
      return updated
    },

    async createProjectUpload(projectId: string, payload: UploadFile): Promise<PresignedUpload> {
      requireAuth()
      const record = getProjectRecords().get(projectId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek tidak ditemukan di ruang kerja ini.',
          status: 404,
          title: 'Not Found',
        })
      }
      return reserveMockProjectUpload(
        record,
        payload,
        generateMockUuid(7000 + idCounter++),
        getNowMs(),
        pendingProjectUploads,
      )
    },

    async createProjectWorkVersion(
      projectId: string,
      payload: CreateWorkVersion,
    ): Promise<WorkVersion> {
      requireAuth()
      const record = getProjectRecords().get(projectId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek tidak ditemukan di ruang kerja ini.',
          status: 404,
          title: 'Not Found',
        })
      }
      const created = createMockWorkVersion(
        record,
        payload,
        pendingProjectUploads,
        getNowMs(),
        generateMockUuid(7500 + idCounter++),
      )
      syncProjectRecordToStores(record)
      return created
    },

    async createDesignerWorkVersionComment(
      projectId: string,
      workVersionId: string,
      payload: CreateWorkVersionComment,
    ): Promise<WorkVersionComment> {
      requireAuth()
      const record = getProjectRecords().get(projectId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek tidak ditemukan di ruang kerja ini.',
          status: 404,
          title: 'Not Found',
        })
      }
      const created = createMockWorkVersionComment(
        record,
        workVersionId,
        'designer',
        payload,
        getNowMs(),
        generateMockUuid(8000 + idCounter++),
      )
      syncProjectRecordToStores(record)
      return created
    },

    async createGuestWorkVersionComment(
      commissionId: string,
      workVersionId: string,
      payload: CreateWorkVersionComment,
    ): Promise<WorkVersionComment> {
      getProjectRecords()
      requireGuestSession(commissionId)
      const record = findProjectByCommissionId(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek untuk komisi ini tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      const created = createMockWorkVersionComment(
        record,
        workVersionId,
        'client',
        payload,
        getNowMs(),
        generateMockUuid(8200 + idCounter++),
      )
      syncProjectRecordToStores(record)
      return created
    },

    async createProjectReview(projectId: string, workVersionId: string): Promise<Review> {
      requireAuth()
      const record = getProjectRecords().get(projectId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek tidak ditemukan di ruang kerja ini.',
          status: 404,
          title: 'Not Found',
        })
      }
      const created = createMockProjectReview(
        record,
        workVersionId,
        getNowMs(),
        generateMockUuid(8400 + idCounter++),
      )
      syncProjectRecordToStores(record)
      return created
    },

    async decideProjectReview(
      commissionId: string,
      reviewId: string,
      payload: DecideReview,
    ): Promise<Project> {
      getProjectRecords()
      requireGuestSession(commissionId)
      const record = findProjectByCommissionId(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek untuk komisi ini tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      const updated = decideMockProjectReview(record, reviewId, payload, getNowMs())
      syncProjectRecordToStores(record)
      return updated
    },

    async sendProjectChangeOffer(
      projectId: string,
      payload: ChangeOfferTerms,
    ): Promise<ChangeOffer> {
      requireAuth()
      const record = getProjectRecords().get(projectId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek tidak ditemukan di ruang kerja ini.',
          status: 404,
          title: 'Not Found',
        })
      }
      const created = sendMockChangeOffer(
        record,
        payload,
        getNowMs(),
        generateMockUuid(8600 + idCounter++),
      )
      syncProjectRecordToStores(record)
      return created
    },

    async decideProjectChangeOffer(
      commissionId: string,
      changeOfferId: string,
      payload: DecideChangeOffer,
    ): Promise<Project> {
      getProjectRecords()
      requireGuestSession(commissionId)
      const record = findProjectByCommissionId(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek untuk komisi ini tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      const updated = decideMockChangeOffer(record, changeOfferId, payload, getNowMs())
      syncProjectRecordToStores(record)
      return updated
    },

    async submitProjectFinalDelivery(
      projectId: string,
      payload: SubmitFinalDelivery,
    ): Promise<Project> {
      requireAuth()
      const record = getProjectRecords().get(projectId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek tidak ditemukan di ruang kerja ini.',
          status: 404,
          title: 'Not Found',
        })
      }
      const updated = submitMockFinalDelivery(
        record,
        payload,
        pendingProjectUploads,
        getNowMs(),
        generateMockUuid(8800 + idCounter++),
      )
      syncProjectRecordToStores(record)
      return updated
    },

    async acceptProjectFinalDelivery(
      commissionId: string,
      payload: AcceptFinalDelivery,
    ): Promise<FinalDeliveryAcceptance> {
      getProjectRecords()
      requireGuestSession(commissionId)
      const record = findProjectByCommissionId(commissionId)
      if (!record) {
        throw new ApiError({
          code: 'not_found',
          detail: 'Proyek untuk komisi ini tidak ditemukan.',
          status: 404,
          title: 'Not Found',
        })
      }
      const acceptance = acceptMockFinalDelivery(record, payload, getNowMs())
      syncProjectRecordToStores(record)
      return acceptance
    },
  }
}
