import type { MockCommissionRecord, MockMagicTokenRecord } from './mock-guest-state'
import type { MockDesignerCommissionRecord } from './mock-inbox-state'
import type {
  AcceptFinalDelivery,
  Agreement,
  AttachmentContentType,
  Brief,
  ChangeOffer,
  ChangeOfferTerms,
  CompletedProject,
  CreateWorkVersion,
  CreateWorkVersionComment,
  DecideChangeOffer,
  DecideReview,
  EditableProjectStatus,
  FinalDeliveryAcceptance,
  GuestCommission,
  Milestone,
  OfferTerms,
  PresignedUpload,
  PrivateFile,
  Project,
  ProjectTracker,
  ProjectTrackerEntry,
  Review,
  SentOfferTerms,
  SubmitFinalDelivery,
  UpdateMilestoneStatus,
  UpdateProjectStatus,
  UploadFile,
  WorkVersion,
  WorkVersionComment,
  WorkVersionCommentAuthorRole,
} from './types'

import { MAX_ATTACHMENT_COUNT, MAX_ATTACHMENT_SIZE_BYTES } from '@/lib/file-validation'

import {
  createMockSvgDataUrl,
  MAGIC_LINK_TTL_MS,
  MOCK_AGREED_COMMISSION_ID,
} from './mock-guest-state'
import { ApiError } from './problem'

export const MOCK_IN_PROGRESS_PROJECT_ID = '25000000-0000-4000-8000-000000000011'
export const MOCK_TODO_PROJECT_ID = '25000000-0000-4000-8000-000000000012'
export const MOCK_IN_REVIEW_PROJECT_ID = '25000000-0000-4000-8000-000000000013'
export const MOCK_FINAL_DELIVERY_PROJECT_ID = '25000000-0000-4000-8000-000000000014'
export const MOCK_COMPLETED_PROJECT_ID = '25000000-0000-4000-8000-000000000015'

export const MOCK_TODO_COMMISSION_ID = '20000000-0000-4000-8000-000000000012'
export const MOCK_IN_REVIEW_COMMISSION_ID = '20000000-0000-4000-8000-000000000013'
export const MOCK_FINAL_DELIVERY_COMMISSION_ID = '20000000-0000-4000-8000-000000000014'
export const MOCK_COMPLETED_COMMISSION_ID = '20000000-0000-4000-8000-000000000015'

export const MOCK_TODO_TOKEN = 'demo-token-todo-v1'
export const MOCK_IN_REVIEW_TOKEN = 'demo-token-in-review-v1'
export const MOCK_FINAL_DELIVERY_TOKEN = 'demo-token-final-delivery-v1'
export const MOCK_COMPLETED_TOKEN = 'demo-token-completed-v1'

export const MOCK_PENDING_REVIEW_ID = '28000000-0000-4000-8000-000000000013'
export const MOCK_PENDING_CHANGE_OFFER_ID = '29000000-0000-4000-8000-000000000013'
export const MOCK_PENDING_FINAL_DELIVERY_ID = '2a000000-0000-4000-8000-000000000014'

const SERVICE_AVATAR_ID = '11000000-0000-4000-8000-000000000001'
const SERVICE_MASCOT_ID = '11000000-0000-4000-8000-000000000002'
const SERVICE_POSTER_ID = '11000000-0000-4000-8000-000000000003'

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const EDITABLE_STATUSES: readonly EditableProjectStatus[] = ['To Do', 'In Progress', 'In Review']
const VALID_MILESTONE_STATUSES: readonly Milestone['status'][] = ['Pending', 'In Progress', 'Done']
const VALID_ATTACHMENT_TYPES: readonly AttachmentContentType[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]

export interface PendingProjectUpload {
  attached: boolean
  completed: boolean
  readonly contentType: AttachmentContentType
  readonly expiresAt: string
  readonly fileId: string
  readonly fileName: string
  readonly projectId: string
  readonly sizeBytes: number
  url: string
}

export interface MockProjectRecord {
  readonly agreement: Agreement
  readonly clientEmail: string
  readonly clientName: string
  readonly fileUrls: Map<string, string>
  project: Project
  readonly serviceId: string
  readonly serviceTitle: string
}

function addDaysIsoDate(baseMs: number, days: number): string {
  return new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

function hoursAgoIso(baseMs: number, hours: number): string {
  return new Date(baseMs - hours * 60 * 60 * 1000).toISOString()
}

function buildInProgressProject(nowMs: number): MockProjectRecord {
  const startDate = addDaysIsoDate(nowMs, -2)
  const deliveryDate = addDaysIsoDate(nowMs, 9)
  const terms: SentOfferTerms = {
    amount: 1_600_000,
    currency: 'IDR',
    deliverables: ['Poster digital 1080 × 1350', 'PDF siap cetak A3 CMYK'],
    deliveryDate,
    extraRevisionPrice: 75_000,
    includedRevisions: 2,
    milestoneLabels: ['Arahan visual', 'Tata letak', 'Finalisasi cetak'],
    scope: 'Poster utama festival kampus versi digital dan siap cetak A3.',
    startDate,
    terms: 'Sesuai ketentuan standar layanan demo.',
    usageRights: 'Commercial',
    usageRightsTerms: 'Untuk publikasi media sosial acara dan cetak A3 di area kampus.',
  }
  const file1Id = '26100000-0000-4000-8000-000000000011'
  const file2Id = '26100000-0000-4000-8000-000000000012'
  const file3Id = '26100000-0000-4000-8000-000000000013'
  const wv1Id = '27100000-0000-4000-8000-000000000011'
  const wv2Id = '27100000-0000-4000-8000-000000000012'

  const agreement: Agreement = {
    id: '24000000-0000-4000-8000-000000000011',
    acceptedAt: hoursAgoIso(nowMs, 36),
    commissionId: MOCK_AGREED_COMMISSION_ID,
    proposalVersionId: '22000000-0000-4000-8000-000000000011',
    terms,
  }

  const project: Project = {
    id: MOCK_IN_PROGRESS_PROJECT_ID,
    changeOffers: [],
    commissionId: MOCK_AGREED_COMMISSION_ID,
    currentTerms: structuredClone(terms),
    revisionLimitReached: true,
    status: 'In Progress',
    usedRevisions: 2,
    milestones: [
      { id: '27000000-0000-4000-8000-000000000001', label: 'Arahan visual', status: 'Done' },
      { id: '27000000-0000-4000-8000-000000000002', label: 'Tata letak', status: 'In Progress' },
      { id: '27000000-0000-4000-8000-000000000003', label: 'Finalisasi cetak', status: 'Pending' },
    ],
    workVersions: [
      {
        id: wv1Id,
        createdAt: hoursAgoIso(nowMs, 26),
        note: 'Eksplorasi tata letak awal dan palet warna neon festival musik kampus beserta panduan grid cetak.',
        versionNumber: 1,
        comments: [
          {
            id: '27200000-0000-4000-8000-000000000011',
            authorRole: 'designer',
            body: 'Silakan beri masukan cepat pada komposisi judul utama — komentar rutin tidak mengurangi jatah revisi.',
            createdAt: hoursAgoIso(nowMs, 25),
          },
          {
            id: '27200000-0000-4000-8000-000000000012',
            authorRole: 'client',
            body: 'Nuansa warnanya sudah sangat pas! Nanti saat tinjauan formal mohon sedikit besarkan tanggal acaranya.',
            createdAt: hoursAgoIso(nowMs, 24),
          },
        ],
        files: [
          {
            id: file1Id,
            contentType: 'image/png',
            fileName: 'poster-konsep-v1.png',
            sizeBytes: 642_000,
          },
          {
            id: file2Id,
            contentType: 'application/pdf',
            fileName: 'panduan-grid-a3-v1.pdf',
            sizeBytes: 1_120_000,
          },
        ],
        reviews: [
          {
            id: '28000000-0000-4000-8000-000000000011',
            decidedAt: hoursAgoIso(nowMs, 20),
            requestedAt: hoursAgoIso(nowMs, 22),
            status: 'Changes Requested',
            workVersionId: wv1Id,
            decisionNote:
              'Mohon perbesar tipografi tanggal acara dan tambahkan logo sponsor utama.',
          },
        ],
      },
      {
        id: wv2Id,
        createdAt: hoursAgoIso(nowMs, 12),
        note: 'Pembaruan tipografi tanggal acara, penyesuaian kontras panggung, dan penambahan blok sponsor bawah.',
        versionNumber: 2,
        comments: [
          {
            id: '27200000-0000-4000-8000-000000000013',
            authorRole: 'client',
            body: 'Sudah jauh lebih terbaca, namun panitia baru mengirim daftar penampil tambahan.',
            createdAt: hoursAgoIso(nowMs, 9),
          },
        ],
        files: [
          {
            id: file3Id,
            contentType: 'image/png',
            fileName: 'poster-tata-letak-v2.png',
            sizeBytes: 718_500,
          },
        ],
        reviews: [
          {
            id: '28000000-0000-4000-8000-000000000012',
            decidedAt: hoursAgoIso(nowMs, 6),
            requestedAt: hoursAgoIso(nowMs, 10),
            status: 'Changes Requested',
            workVersionId: wv2Id,
            decisionNote:
              'Mohon sesuaikan susunan line-up artis tambahan dan tambahkan versi rasio story.',
          },
        ],
      },
    ],
  }

  return {
    agreement,
    clientEmail: 'raka.demo@example.com',
    clientName: 'Raka Pratama',
    project,
    serviceId: SERVICE_POSTER_ID,
    serviceTitle: 'Desain Poster & Key Visual Acara',
    fileUrls: new Map([
      [file1Id, createMockSvgDataUrl('Poster Konsep v1', 'Pratinjau progres PNG', '#2563eb')],
      [
        file2Id,
        createMockSvgDataUrl('Panduan Grid A3 v1', 'Dokumen spesifikasi cetak PDF', '#0f766e'),
      ],
      [file3Id, createMockSvgDataUrl('Poster Tata Letak v2', 'Pembaruan tipografi PNG', '#1d4ed8')],
    ]),
  }
}

function buildToDoProject(nowMs: number): MockProjectRecord {
  // Non-overlapping window relative to Sinta's capacity check (now+1..now+8)
  const startDate = addDaysIsoDate(nowMs, 15)
  const deliveryDate = addDaysIsoDate(nowMs, 25)
  const terms: SentOfferTerms = {
    amount: 1_040_000,
    currency: 'IDR',
    deliverables: ['PNG maskot resolusi tinggi', 'Versi latar transparan'],
    deliveryDate,
    extraRevisionPrice: 150_000,
    includedRevisions: 2,
    milestoneLabels: ['Konsep maskot', 'Sketsa', 'Pewarnaan', 'Penyerahan'],
    scope: 'Ilustrasi maskot karakter kucing oranye untuk profil media sosial dan stiker kemasan.',
    startDate,
    terms: 'Hak pakai komersial mencakup media sosial toko dan stiker kemasan cetak lokal.',
    usageRights: 'Commercial',
    usageRightsTerms: 'Media sosial toko roti rumahan dan stiker kemasan hingga 5.000 cetak.',
  }

  const agreement: Agreement = {
    id: '24000000-0000-4000-8000-000000000012',
    acceptedAt: hoursAgoIso(nowMs, 18),
    commissionId: MOCK_TODO_COMMISSION_ID,
    proposalVersionId: '22000000-0000-4000-8000-000000000012',
    terms,
  }

  const project: Project = {
    id: MOCK_TODO_PROJECT_ID,
    changeOffers: [],
    commissionId: MOCK_TODO_COMMISSION_ID,
    currentTerms: structuredClone(terms),
    revisionLimitReached: false,
    status: 'To Do',
    usedRevisions: 0,
    workVersions: [],
    milestones: [
      { id: '27000000-0000-4000-8000-000000000011', label: 'Konsep maskot', status: 'Done' },
      { id: '27000000-0000-4000-8000-000000000012', label: 'Sketsa', status: 'In Progress' },
      { id: '27000000-0000-4000-8000-000000000013', label: 'Pewarnaan', status: 'Pending' },
      { id: '27000000-0000-4000-8000-000000000014', label: 'Penyerahan', status: 'Pending' },
    ],
  }

  return {
    agreement,
    clientEmail: 'nadia.demo@example.com',
    clientName: 'Nadia Kusuma',
    fileUrls: new Map(),
    project,
    serviceId: SERVICE_MASCOT_ID,
    serviceTitle: 'Ilustrasi Maskot Brand',
  }
}

function buildInReviewProject(nowMs: number): MockProjectRecord {
  const startDate = addDaysIsoDate(nowMs, 16)
  const deliveryDate = addDaysIsoDate(nowMs, 23)
  const proposedDeliveryDate = addDaysIsoDate(nowMs, 27)
  const terms: SentOfferTerms = {
    amount: 350_000,
    currency: 'IDR',
    deliverables: ['Satu berkas PNG 2048 × 2048 piksel', 'Versi latar transparan PNG'],
    deliveryDate,
    extraRevisionPrice: 75_000,
    includedRevisions: 2,
    milestoneLabels: ['Sketsa', 'Pewarnaan', 'Penyerahan'],
    scope: 'Ilustrasi avatar karakter setengah badan gaya editorial dengan latar warna pastel.',
    startDate,
    terms: 'Harga mencakup 2 kali revisi minor pada tahap sketsa dan pewarnaan.',
    usageRights: 'Personal',
    usageRightsTerms: 'Penggunaan pribadi untuk avatar kanal dan profil media sosial.',
  }

  const file1Id = '26100000-0000-4000-8000-000000000021'
  const file2Id = '26100000-0000-4000-8000-000000000022'
  const wv1Id = '27100000-0000-4000-8000-000000000021'
  const wv2Id = '27100000-0000-4000-8000-000000000022'

  const agreement: Agreement = {
    id: '24000000-0000-4000-8000-000000000013',
    acceptedAt: hoursAgoIso(nowMs, 60),
    commissionId: MOCK_IN_REVIEW_COMMISSION_ID,
    proposalVersionId: '22000000-0000-4000-8000-000000000013',
    terms,
  }

  const project: Project = {
    id: MOCK_IN_REVIEW_PROJECT_ID,
    commissionId: MOCK_IN_REVIEW_COMMISSION_ID,
    currentTerms: structuredClone(terms),
    revisionLimitReached: false,
    status: 'In Review',
    usedRevisions: 1,
    changeOffers: [
      {
        id: MOCK_PENDING_CHANGE_OFFER_ID,
        sentAt: hoursAgoIso(nowMs, 3),
        status: 'Pending',
        proposedTerms: {
          amount: 525_000,
          deliveryDate: proposedDeliveryDate,
          scope:
            'Ilustrasi avatar karakter setengah badan gaya editorial + adaptasi banner header profil 1500 × 500 piksel.',
        },
      },
    ],
    milestones: [
      { id: '27000000-0000-4000-8000-000000000021', label: 'Sketsa', status: 'Done' },
      { id: '27000000-0000-4000-8000-000000000022', label: 'Pewarnaan', status: 'Done' },
      { id: '27000000-0000-4000-8000-000000000023', label: 'Penyerahan', status: 'In Progress' },
    ],
    workVersions: [
      {
        id: wv1Id,
        comments: [],
        createdAt: hoursAgoIso(nowMs, 42),
        note: 'Sketsa pose awal dan variasi ekspresi karakter.',
        versionNumber: 1,
        files: [
          {
            id: file1Id,
            contentType: 'image/png',
            fileName: 'avatar-sketsa-v1.png',
            sizeBytes: 388_000,
          },
        ],
        reviews: [
          {
            id: '28000000-0000-4000-8000-000000000021',
            decidedAt: hoursAgoIso(nowMs, 36),
            decisionNote: 'Mohon sesuaikan bentuk kacamata agar sedikit lebih membulat.',
            requestedAt: hoursAgoIso(nowMs, 40),
            status: 'Changes Requested',
            workVersionId: wv1Id,
          },
        ],
      },
      {
        id: wv2Id,
        createdAt: hoursAgoIso(nowMs, 8),
        note: 'Pewarnaan lengkap sesuai revisi kacamata bulat dan pencahayaan hangat.',
        versionNumber: 2,
        comments: [
          {
            id: '27200000-0000-4000-8000-000000000021',
            authorRole: 'designer',
            body: 'Tinjauan formal telah diajukan untuk versi pewarnaan ini. Silakan setujui atau tuliskan catatan perubahan.',
            createdAt: hoursAgoIso(nowMs, 7),
          },
        ],
        files: [
          {
            id: file2Id,
            contentType: 'image/png',
            fileName: 'avatar-pewarnaan-v2.png',
            sizeBytes: 512_000,
          },
        ],
        reviews: [
          {
            id: MOCK_PENDING_REVIEW_ID,
            requestedAt: hoursAgoIso(nowMs, 7),
            status: 'Pending',
            workVersionId: wv2Id,
          },
        ],
      },
    ],
  }

  return {
    agreement,
    clientEmail: 'tari.demo@example.com',
    clientName: 'Tari Anindita',
    project,
    serviceId: SERVICE_AVATAR_ID,
    serviceTitle: 'Ilustrasi Avatar Karakter',
    fileUrls: new Map([
      [file1Id, createMockSvgDataUrl('Avatar Sketsa v1', 'Sketsa pose & ekspresi PNG', '#2563eb')],
      [
        file2Id,
        createMockSvgDataUrl('Avatar Pewarnaan v2', 'Menunggu tinjauan formal klien', '#14b8a6'),
      ],
    ]),
  }
}

function buildFinalDeliveryProject(nowMs: number): MockProjectRecord {
  const startDate = addDaysIsoDate(nowMs, -14)
  const deliveryDate = addDaysIsoDate(nowMs, -4)
  const terms: SentOfferTerms = {
    amount: 1_450_000,
    currency: 'IDR',
    deliverables: ['Poster utama 1080 × 1350 PNG', 'Berkas cetak CMYK A2 PDF'],
    deliveryDate,
    extraRevisionPrice: 75_000,
    includedRevisions: 2,
    milestoneLabels: ['Arahan visual', 'Tata letak', 'Finalisasi cetak'],
    scope: 'Key visual pameran keramik lokal beserta adaptasi poster cetak A2.',
    startDate,
    terms: 'Berkas akhir diserahkan dalam format siap tayang dan siap cetak CMYK.',
    usageRights: 'Commercial',
    usageRightsTerms: 'Publikasi pameran, katalog cetak, dan media sosial resmi acara.',
  }

  const wvFileId = '26100000-0000-4000-8000-000000000031'
  const finalFile1Id = '26100000-0000-4000-8000-000000000032'
  const finalFile2Id = '26100000-0000-4000-8000-000000000033'
  const wv1Id = '27100000-0000-4000-8000-000000000031'

  const agreement: Agreement = {
    id: '24000000-0000-4000-8000-000000000014',
    acceptedAt: hoursAgoIso(nowMs, 120),
    commissionId: MOCK_FINAL_DELIVERY_COMMISSION_ID,
    proposalVersionId: '22000000-0000-4000-8000-000000000014',
    terms,
  }

  const project: Project = {
    id: MOCK_FINAL_DELIVERY_PROJECT_ID,
    changeOffers: [],
    commissionId: MOCK_FINAL_DELIVERY_COMMISSION_ID,
    currentTerms: structuredClone(terms),
    revisionLimitReached: false,
    status: 'In Review',
    usedRevisions: 0,
    finalDelivery: {
      id: MOCK_PENDING_FINAL_DELIVERY_ID,
      note: 'Seluruh berkas siap tayang digital dan cetak CMYK A2 sudah diperiksa bleed 3 mm. Silakan tinjau dan terima hasil akhir jika sudah sesuai.',
      status: 'Pending',
      submittedAt: hoursAgoIso(nowMs, 4),
      files: [
        {
          id: finalFile1Id,
          contentType: 'application/pdf',
          fileName: 'key-visual-final-cmyk-a2.pdf',
          sizeBytes: 3_420_000,
        },
        {
          id: finalFile2Id,
          contentType: 'image/png',
          fileName: 'key-visual-digital-1080x1350.png',
          sizeBytes: 1_180_000,
        },
      ],
    },
    milestones: [
      { id: '27000000-0000-4000-8000-000000000031', label: 'Arahan visual', status: 'Done' },
      { id: '27000000-0000-4000-8000-000000000032', label: 'Tata letak', status: 'Done' },
      { id: '27000000-0000-4000-8000-000000000033', label: 'Finalisasi cetak', status: 'Done' },
    ],
    workVersions: [
      {
        id: wv1Id,
        comments: [],
        createdAt: hoursAgoIso(nowMs, 48),
        note: 'Pratinjau tata letak final sebelum ekspor CMYK.',
        versionNumber: 1,
        files: [
          {
            id: wvFileId,
            contentType: 'image/png',
            fileName: 'key-visual-preview-v1.png',
            sizeBytes: 810_000,
          },
        ],
        reviews: [
          {
            id: '28000000-0000-4000-8000-000000000031',
            decidedAt: hoursAgoIso(nowMs, 30),
            decisionNote: 'Sudah sangat sesuai, lanjutkan ke berkas final siap cetak.',
            requestedAt: hoursAgoIso(nowMs, 40),
            status: 'Approved',
            workVersionId: wv1Id,
          },
        ],
      },
    ],
  }

  return {
    agreement,
    clientEmail: 'fajar.demo@example.com',
    clientName: 'Fajar Nugroho',
    project,
    serviceId: SERVICE_POSTER_ID,
    serviceTitle: 'Desain Poster & Key Visual Acara',
    fileUrls: new Map([
      [wvFileId, createMockSvgDataUrl('Key Visual Preview v1', 'Pratinjau disetujui', '#2563eb')],
      [
        finalFile1Id,
        createMockSvgDataUrl('Key Visual Final CMYK A2', 'Berkas akhir PDF siap cetak', '#0f766e'),
      ],
      [
        finalFile2Id,
        createMockSvgDataUrl('Key Visual Digital', 'Berkas akhir PNG 1080×1350', '#1d4ed8'),
      ],
    ]),
  }
}

function buildCompletedProject(nowMs: number): MockProjectRecord {
  const startDate = addDaysIsoDate(nowMs, -24)
  const originalDelivery = addDaysIsoDate(nowMs, -12)
  const updatedDelivery = addDaysIsoDate(nowMs, -9)
  const originalTerms: SentOfferTerms = {
    amount: 950_000,
    currency: 'IDR',
    deliverables: ['Maskot PNG resolusi tinggi', '3 ekspresi tambahan'],
    deliveryDate: originalDelivery,
    extraRevisionPrice: 150_000,
    includedRevisions: 2,
    milestoneLabels: ['Konsep maskot', 'Sketsa', 'Pewarnaan', 'Penyerahan'],
    scope: 'Maskot karakter teh tarik untuk kemasan botol dan media sosial.',
    startDate,
    terms: 'Sesuai ketentuan layanan maskot brand.',
    usageRights: 'Commercial',
    usageRightsTerms: 'Kemasan botol dan promosi digital resmi merek.',
  }
  const currentTerms: OfferTerms = {
    ...originalTerms,
    amount: 1_100_000,
    deliveryDate: updatedDelivery,
    scope: 'Maskot karakter teh tarik untuk kemasan botol, media sosial, dan 2 pose promosi.',
  }

  const finalFileId = '26100000-0000-4000-8000-000000000041'
  const agreement: Agreement = {
    id: '24000000-0000-4000-8000-000000000015',
    acceptedAt: hoursAgoIso(nowMs, 360),
    commissionId: MOCK_COMPLETED_COMMISSION_ID,
    proposalVersionId: '22000000-0000-4000-8000-000000000015',
    terms: originalTerms,
  }

  const project: CompletedProject = {
    id: MOCK_COMPLETED_PROJECT_ID,
    commissionId: MOCK_COMPLETED_COMMISSION_ID,
    currentTerms,
    revisionLimitReached: false,
    status: 'Completed',
    usedRevisions: 1,
    workVersions: [],
    changeOffers: [
      {
        id: '29000000-0000-4000-8000-000000000015',
        decidedAt: hoursAgoIso(nowMs, 260),
        sentAt: hoursAgoIso(nowMs, 280),
        status: 'Accepted',
        proposedTerms: {
          amount: 1_100_000,
          deliveryDate: updatedDelivery,
          scope: currentTerms.scope,
        },
      },
    ],
    finalDelivery: {
      id: '2a000000-0000-4000-8000-000000000015',
      acceptedAt: hoursAgoIso(nowMs, 168),
      note: 'Paket berkas akhir maskot lengkap dengan 2 pose promosi tambahan.',
      status: 'Accepted',
      submittedAt: hoursAgoIso(nowMs, 180),
      files: [
        {
          id: finalFileId,
          contentType: 'image/png',
          fileName: 'maskot-teh-tarik-final-pack.png',
          sizeBytes: 2_340_000,
        },
      ],
    },
    milestones: [
      { id: '27000000-0000-4000-8000-000000000041', label: 'Konsep maskot', status: 'Done' },
      { id: '27000000-0000-4000-8000-000000000042', label: 'Sketsa', status: 'Done' },
      { id: '27000000-0000-4000-8000-000000000043', label: 'Pewarnaan', status: 'Done' },
      { id: '27000000-0000-4000-8000-000000000044', label: 'Penyerahan', status: 'Done' },
    ],
  }

  return {
    agreement,
    clientEmail: 'ayu.demo@example.com',
    clientName: 'Ayu Kartika',
    project,
    serviceId: SERVICE_MASCOT_ID,
    serviceTitle: 'Ilustrasi Maskot Brand',
    fileUrls: new Map([
      [
        finalFileId,
        createMockSvgDataUrl('Maskot Teh Tarik Final', 'Arsip berkas akhir disetujui', '#059669'),
      ],
    ]),
  }
}

export function createInitialMockProjectRecords(nowMs: number): Map<string, MockProjectRecord> {
  const seeded = [
    buildInProgressProject(nowMs),
    buildToDoProject(nowMs),
    buildInReviewProject(nowMs),
    buildFinalDeliveryProject(nowMs),
    buildCompletedProject(nowMs),
  ]
  return new Map(seeded.map(record => [record.project.id, record]))
}

export function createMockProjectTokens(nowMs: number): Map<string, MockMagicTokenRecord> {
  const expiresAt = new Date(nowMs + MAGIC_LINK_TTL_MS).toISOString()
  return new Map<string, MockMagicTokenRecord>([
    [
      MOCK_TODO_TOKEN,
      { commissionId: MOCK_TODO_COMMISSION_ID, expiresAt, token: MOCK_TODO_TOKEN, used: false },
    ],
    [
      MOCK_IN_REVIEW_TOKEN,
      {
        commissionId: MOCK_IN_REVIEW_COMMISSION_ID,
        expiresAt,
        token: MOCK_IN_REVIEW_TOKEN,
        used: false,
      },
    ],
    [
      MOCK_FINAL_DELIVERY_TOKEN,
      {
        commissionId: MOCK_FINAL_DELIVERY_COMMISSION_ID,
        expiresAt,
        token: MOCK_FINAL_DELIVERY_TOKEN,
        used: false,
      },
    ],
    [
      MOCK_COMPLETED_TOKEN,
      {
        commissionId: MOCK_COMPLETED_COMMISSION_ID,
        expiresAt,
        token: MOCK_COMPLETED_TOKEN,
        used: false,
      },
    ],
  ])
}

export function buildGuestRecordFromProjectRecord(
  record: MockProjectRecord,
  existing?: MockCommissionRecord,
): MockCommissionRecord {
  const commissionStatus = record.project.status === 'Completed' ? 'Completed' : 'Agreed'
  const mergedFileUrls = new Map(existing?.fileUrls ?? [])
  for (const [fileId, url] of record.fileUrls.entries()) {
    mergedFileUrls.set(fileId, url)
  }

  const commission: GuestCommission = existing
    ? {
        ...existing.commission,
        agreement: structuredClone(record.agreement),
        project: structuredClone(record.project),
        status: commissionStatus,
      }
    : {
        id: record.project.commissionId,
        agreement: structuredClone(record.agreement),
        project: structuredClone(record.project),
        serviceTitle: record.serviceTitle,
        status: commissionStatus,
        brief: {
          answers: [],
          attachments: [],
          clientEmail: record.clientEmail,
          clientName: record.clientName,
          description: record.agreement.terms.scope,
          submittedAt: record.agreement.acceptedAt,
          version: 1,
          ...(record.agreement.terms.deliveryDate
            ? { preferredDeadline: record.agreement.terms.deliveryDate }
            : {}),
        },
      }

  return {
    commission,
    fileUrls: mergedFileUrls,
  }
}

export function buildInboxRecordFromProjectRecord(
  record: MockProjectRecord,
  originalBrief?: Brief,
): MockDesignerCommissionRecord {
  const commissionStatus = record.project.status === 'Completed' ? 'Completed' : 'Agreed'
  const runId = `30000000-0000-4000-8000-${record.project.id.slice(-12)}`
  const proposalVersionId = record.agreement.proposalVersionId
  const sentAt = record.agreement.acceptedAt
  const expiresAt = new Date(Date.parse(sentAt) + 72 * 60 * 60 * 1000).toISOString()

  const brief: Brief = originalBrief
    ? structuredClone(originalBrief)
    : {
        answers: [],
        attachments: [],
        clientEmail: record.clientEmail,
        clientName: record.clientName,
        description: record.agreement.terms.scope,
        submittedAt: sentAt,
        version: 1,
        ...(record.agreement.terms.deliveryDate
          ? { preferredDeadline: record.agreement.terms.deliveryDate }
          : {}),
      }

  return {
    fileUrls: new Map(record.fileUrls),
    pollingPlan: null,
    analysis: {
      id: runId,
      invalidated: true,
      status: 'Completed',
      toolCalls: [],
    },
    commission: {
      id: record.project.commissionId,
      agreement: structuredClone(record.agreement),
      analysis: { id: runId, invalidated: true, status: 'Completed' },
      brief,
      projectId: record.project.id,
      serviceId: record.serviceId,
      serviceTitle: record.serviceTitle,
      status: commissionStatus,
      ...(record.agreement.terms.startDate && record.agreement.terms.deliveryDate
        ? {
            hold: {
              id: `23000000-0000-4000-8000-${record.project.id.slice(-12)}`,
              deliveryDate: record.agreement.terms.deliveryDate,
              expiresAt,
              proposalVersionId,
              startDate: record.agreement.terms.startDate,
              status: 'Locked' as const,
            },
          }
        : {}),
      proposalVersions: [
        {
          id: proposalVersionId,
          expiresAt,
          sentAt,
          status: 'Accepted',
          terms: structuredClone(record.agreement.terms),
          version: 1,
        },
      ],
    },
  }
}

export function buildMockProjectTracker(
  records: ReadonlyMap<string, MockProjectRecord>,
): ProjectTracker {
  const projects: ProjectTrackerEntry[] = [...records.values()].map(record => ({
    id: record.project.id,
    clientName: record.clientName,
    commissionId: record.project.commissionId,
    serviceTitle: record.serviceTitle,
    status: record.project.status,
    ...(record.project.currentTerms.deliveryDate
      ? { deliveryDate: record.project.currentTerms.deliveryDate }
      : {}),
  }))
  return { projects }
}

function assertProjectActive(project: Project): void {
  if (project.status === 'Completed') {
    throw new ApiError({
      code: 'project_completed',
      detail: 'Proyek yang sudah Selesai tidak dapat diubah lagi.',
      status: 409,
      title: 'Conflict',
    })
  }
}

export function updateMockProjectStatus(
  record: MockProjectRecord,
  payload: UpdateProjectStatus,
): Project {
  assertProjectActive(record.project)

  if (!EDITABLE_STATUSES.includes(payload.status)) {
    throw new ApiError({
      code: 'invalid_project_status',
      detail: 'Status proyek tidak valid atau hanya dapat diselesaikan oleh klien.',
      errors: [{ message: 'Pilih To Do, In Progress, atau In Review.', pointer: '/status' }],
      status: 400,
      title: 'Bad Request',
    })
  }

  if (record.project.finalDelivery?.status === 'Pending' && payload.status !== 'In Review') {
    throw new ApiError({
      code: 'final_delivery_pending',
      status: 409,
      title: 'Conflict',
      detail:
        'Proyek dengan penyerahan akhir yang menunggu persetujuan klien harus tetap Dalam peninjauan.',
    })
  }

  record.project = {
    ...record.project,
    status: payload.status,
  }
  return structuredClone(record.project)
}

export function updateMockProjectMilestone(
  record: MockProjectRecord,
  milestoneId: string,
  payload: UpdateMilestoneStatus,
): Milestone {
  assertProjectActive(record.project)

  if (!VALID_MILESTONE_STATUSES.includes(payload.status)) {
    throw new ApiError({
      code: 'bad_request',
      detail: 'Status milestone harus Pending, In Progress, atau Done.',
      errors: [{ message: 'Status milestone tidak valid.', pointer: '/status' }],
      status: 400,
      title: 'Bad Request',
    })
  }

  const target = record.project.milestones.find(item => item.id === milestoneId)
  if (!target) {
    throw new ApiError({
      code: 'not_found',
      detail: 'Milestone tidak ditemukan pada proyek ini.',
      status: 404,
      title: 'Not Found',
    })
  }

  const updated: Milestone = {
    ...target,
    status: payload.status,
  }
  record.project = {
    ...record.project,
    milestones: record.project.milestones.map(item => (item.id === milestoneId ? updated : item)),
  }
  return structuredClone(updated)
}

export function reserveMockProjectUpload(
  record: MockProjectRecord,
  payload: UploadFile,
  fileId: string,
  nowMs: number,
  pendingProjectUploads: Map<string, PendingProjectUpload>,
): PresignedUpload {
  assertProjectActive(record.project)

  if (!payload.fileName.trim() || payload.fileName.length > 255) {
    throw new ApiError({
      code: 'validation_failed',
      detail: 'Nama berkas wajib diisi (maks. 255 karakter).',
      errors: [{ message: 'Nama berkas tidak valid.', pointer: '/fileName' }],
      status: 422,
      title: 'Unprocessable Entity',
    })
  }
  if (!VALID_ATTACHMENT_TYPES.includes(payload.contentType)) {
    throw new ApiError({
      code: 'upload_invalid_media_type',
      detail: 'Format berkas harus PNG, JPG, WebP, atau PDF.',
      status: 422,
      title: 'Unprocessable Entity',
      errors: [
        { message: 'Hanya PNG, JPG, WebP, atau PDF yang diizinkan.', pointer: '/contentType' },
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

  const expiresAt = new Date(nowMs + 10 * 60 * 1000).toISOString()
  pendingProjectUploads.set(fileId, {
    attached: false,
    completed: false,
    contentType: payload.contentType,
    expiresAt,
    fileId,
    fileName: payload.fileName.trim(),
    projectId: record.project.id,
    sizeBytes: payload.sizeBytes,
    url: createMockSvgDataUrl(payload.fileName.trim(), 'Berkas proyek privat', '#2563eb'),
  })

  return {
    expiresAt,
    fileId,
    url: `https://mock-r2.beresin.local/projects/${record.project.id}/${fileId}`,
    headers: {
      'Content-Type': payload.contentType,
      'X-Beresin-Mock-Upload': 'true',
    },
  }
}

function claimProjectFiles(
  projectId: string,
  fileIds: readonly string[],
  pendingProjectUploads: ReadonlyMap<string, PendingProjectUpload>,
  nowMs: number,
  requireAtLeastOne: boolean,
): { readonly files: PrivateFile[]; readonly pending: PendingProjectUpload[] } {
  if (requireAtLeastOne && fileIds.length === 0) {
    throw new ApiError({
      code: 'validation_failed',
      detail: 'Pilih minimal satu berkas untuk dilampirkan.',
      errors: [{ message: 'Minimal satu berkas wajib dilampirkan.', pointer: '/fileIds' }],
      status: 422,
      title: 'Unprocessable Entity',
    })
  }

  if (fileIds.length > MAX_ATTACHMENT_COUNT) {
    throw new ApiError({
      code: 'validation_failed',
      detail: `Maksimal ${MAX_ATTACHMENT_COUNT} berkas dapat dilampirkan.`,
      status: 422,
      title: 'Unprocessable Entity',
      errors: [
        { message: `Maksimal ${MAX_ATTACHMENT_COUNT} berkas diperbolehkan.`, pointer: '/fileIds' },
      ],
    })
  }

  const seenIds = new Set<string>()
  const files: PrivateFile[] = []
  const pendingList: PendingProjectUpload[] = []

  fileIds.forEach((fileId, index) => {
    if (seenIds.has(fileId)) {
      throw new ApiError({
        code: 'validation_failed',
        detail: 'Daftar berkas tidak boleh berisi ID duplikat.',
        errors: [{ message: 'ID berkas duplikat.', pointer: `/fileIds/${index}` }],
        status: 422,
        title: 'Unprocessable Entity',
      })
    }
    seenIds.add(fileId)

    const entry = pendingProjectUploads.get(fileId)
    if (!entry || entry.projectId !== projectId || entry.attached) {
      throw new ApiError({
        code: 'upload_incomplete',
        detail: 'Berkas unggahan tidak valid untuk proyek ini atau sudah digunakan.',
        errors: [{ message: 'Reservasi berkas tidak valid.', pointer: `/fileIds/${index}` }],
        status: 422,
        title: 'Unprocessable Entity',
      })
    }
    if (!entry.completed) {
      throw new ApiError({
        code: 'upload_incomplete',
        detail: 'Berkas belum selesai diunggah ke penyimpanan.',
        errors: [{ message: 'Unggahan belum selesai.', pointer: `/fileIds/${index}` }],
        status: 422,
        title: 'Unprocessable Entity',
      })
    }
    if (Date.parse(entry.expiresAt) <= nowMs) {
      throw new ApiError({
        code: 'upload_incomplete',
        detail: 'Reservasi unggahan berkas telah kedaluwarsa. Unggah ulang berkas.',
        errors: [{ message: 'Reservasi berkas kedaluwarsa.', pointer: `/fileIds/${index}` }],
        status: 422,
        title: 'Unprocessable Entity',
      })
    }

    pendingList.push(entry)
    files.push({
      id: entry.fileId,
      contentType: entry.contentType,
      fileName: entry.fileName,
      sizeBytes: entry.sizeBytes,
    })
  })

  return { files, pending: pendingList }
}

export function createMockWorkVersion(
  record: MockProjectRecord,
  payload: CreateWorkVersion,
  pendingProjectUploads: ReadonlyMap<string, PendingProjectUpload>,
  nowMs: number,
  workVersionId: string,
): WorkVersion {
  assertProjectActive(record.project)

  const trimmedNote = payload.note?.trim()
  const fileIds = payload.fileIds ?? []

  if (payload.note !== undefined && (!trimmedNote || trimmedNote.length === 0)) {
    throw new ApiError({
      code: 'validation_failed',
      detail: 'Catatan pembaruan tidak boleh hanya spasi.',
      errors: [{ message: 'Tuliskan catatan yang valid.', pointer: '/note' }],
      status: 422,
      title: 'Unprocessable Entity',
    })
  }

  if (!trimmedNote && fileIds.length === 0) {
    throw new ApiError({
      code: 'validation_failed',
      detail: 'Isi catatan progres, lampirkan minimal satu berkas, atau keduanya.',
      errors: [{ message: 'Catatan atau berkas wajib diisi.', pointer: '/note' }],
      status: 422,
      title: 'Unprocessable Entity',
    })
  }

  const { files, pending } = claimProjectFiles(
    record.project.id,
    fileIds,
    pendingProjectUploads,
    nowMs,
    false,
  )

  for (const item of pending) {
    item.attached = true
    record.fileUrls.set(item.fileId, item.url)
  }

  const nextVersionNumber =
    record.project.workVersions.reduce((max, item) => Math.max(max, item.versionNumber), 0) + 1

  const created: WorkVersion = {
    id: workVersionId,
    comments: [],
    createdAt: new Date(nowMs).toISOString(),
    files,
    reviews: [],
    versionNumber: nextVersionNumber,
    ...(trimmedNote ? { note: trimmedNote } : {}),
  }

  record.project = {
    ...record.project,
    workVersions: [...record.project.workVersions, created],
  }

  return structuredClone(created)
}

export function createMockWorkVersionComment(
  record: MockProjectRecord,
  workVersionId: string,
  authorRole: WorkVersionCommentAuthorRole,
  payload: CreateWorkVersionComment,
  nowMs: number,
  commentId: string,
): WorkVersionComment {
  assertProjectActive(record.project)

  const trimmedBody = payload.body.trim()
  if (!trimmedBody) {
    throw new ApiError({
      code: 'bad_request',
      detail: 'Isi komentar tidak boleh kosong.',
      errors: [{ message: 'Tuliskan komentar sebelum mengirim.', pointer: '/body' }],
      status: 400,
      title: 'Bad Request',
    })
  }

  const target = record.project.workVersions.find(version => version.id === workVersionId)
  if (!target) {
    throw new ApiError({
      code: 'not_found',
      detail: 'Versi karya tidak ditemukan pada proyek ini.',
      status: 404,
      title: 'Not Found',
    })
  }

  const comment: WorkVersionComment = {
    id: commentId,
    authorRole,
    body: trimmedBody,
    createdAt: new Date(nowMs).toISOString(),
  }

  record.project = {
    ...record.project,
    workVersions: record.project.workVersions.map(version =>
      version.id === workVersionId
        ? { ...version, comments: [...version.comments, comment] }
        : version,
    ),
  }

  return structuredClone(comment)
}

export function createMockProjectReview(
  record: MockProjectRecord,
  workVersionId: string,
  nowMs: number,
  reviewId: string,
): Review {
  assertProjectActive(record.project)

  const target = record.project.workVersions.find(version => version.id === workVersionId)
  if (!target) {
    throw new ApiError({
      code: 'not_found',
      detail: 'Versi karya tidak ditemukan pada proyek ini.',
      status: 404,
      title: 'Not Found',
    })
  }

  if (target.reviews.some(review => review.status === 'Pending')) {
    throw new ApiError({
      code: 'review_already_pending',
      detail: 'Versi karya ini sudah memiliki permintaan tinjauan formal yang masih menunggu.',
      status: 409,
      title: 'Conflict',
    })
  }

  const review: Review = {
    id: reviewId,
    requestedAt: new Date(nowMs).toISOString(),
    status: 'Pending',
    workVersionId,
  }

  record.project = {
    ...record.project,
    workVersions: record.project.workVersions.map(version =>
      version.id === workVersionId
        ? { ...version, reviews: [...version.reviews, review] }
        : version,
    ),
  }

  return structuredClone(review)
}

export function decideMockProjectReview(
  record: MockProjectRecord,
  reviewId: string,
  payload: DecideReview,
  nowMs: number,
): Project {
  assertProjectActive(record.project)

  if (payload.decision !== 'approve' && payload.decision !== 'requestChanges') {
    throw new ApiError({
      code: 'bad_request',
      detail: 'Keputusan tinjauan harus approve atau requestChanges.',
      errors: [{ message: 'Keputusan tidak valid.', pointer: '/decision' }],
      status: 400,
      title: 'Bad Request',
    })
  }

  const trimmedNote = payload.note.trim()
  if (!trimmedNote) {
    throw new ApiError({
      code: 'bad_request',
      detail: 'Catatan keputusan tinjauan wajib diisi.',
      errors: [{ message: 'Tuliskan catatan keputusan Anda.', pointer: '/note' }],
      status: 400,
      title: 'Bad Request',
    })
  }

  let matchedReview: Review | undefined
  for (const version of record.project.workVersions) {
    const found = version.reviews.find(review => review.id === reviewId)
    if (found) {
      matchedReview = found
      break
    }
  }

  if (!matchedReview) {
    throw new ApiError({
      code: 'not_found',
      detail: 'Permintaan tinjauan formal tidak ditemukan.',
      status: 404,
      title: 'Not Found',
    })
  }

  if (matchedReview.status !== 'Pending') {
    throw new ApiError({
      code: 'review_not_pending',
      detail: 'Tinjauan formal ini sudah diputuskan sebelumnya.',
      status: 409,
      title: 'Conflict',
    })
  }

  const nextStatus = payload.decision === 'approve' ? 'Approved' : 'Changes Requested'
  const decidedAt = new Date(nowMs).toISOString()
  const nextUsedRevisions =
    payload.decision === 'requestChanges'
      ? record.project.usedRevisions + 1
      : record.project.usedRevisions
  const nextLimitReached = nextUsedRevisions >= record.project.currentTerms.includedRevisions

  record.project = {
    ...record.project,
    revisionLimitReached: nextLimitReached,
    usedRevisions: nextUsedRevisions,
    workVersions: record.project.workVersions.map(version => ({
      ...version,
      reviews: version.reviews.map(review =>
        review.id === reviewId
          ? {
              ...review,
              decidedAt,
              decisionNote: trimmedNote,
              status: nextStatus,
            }
          : review,
      ),
    })),
  }

  return structuredClone(record.project)
}

function validateChangeOfferDeliveryDate(
  deliveryDate: string | undefined,
  projectStartDate: string | undefined,
  fieldErrors: { message: string; pointer: string }[],
): string | undefined {
  if (deliveryDate === undefined) {
    return undefined
  }
  if (!DATE_ONLY_PATTERN.test(deliveryDate)) {
    fieldErrors.push({
      message: 'Tanggal pengiriman baru harus berformat YYYY-MM-DD.',
      pointer: '/deliveryDate',
    })
    return undefined
  }
  if (projectStartDate && deliveryDate < projectStartDate) {
    fieldErrors.push({
      message: 'Tanggal pengiriman harus sama dengan atau setelah tanggal mulai proyek.',
      pointer: '/deliveryDate',
    })
    return undefined
  }
  return deliveryDate
}

function validateChangeOfferPayload(
  payload: ChangeOfferTerms,
  projectStartDate?: string,
): ChangeOfferTerms {
  const fieldErrors: { message: string; pointer: string }[] = []
  const proposedTerms: {
    amount?: number
    deliveryDate?: string
    scope?: string
  } = {}

  if (payload.amount !== undefined) {
    if (!Number.isSafeInteger(payload.amount) || payload.amount < 0) {
      fieldErrors.push({
        message: 'Total harga baru harus berupa angka bulat >= 0.',
        pointer: '/amount',
      })
    } else {
      proposedTerms.amount = payload.amount
    }
  }

  if (payload.scope !== undefined) {
    const trimmedScope = payload.scope.trim()
    if (!trimmedScope) {
      fieldErrors.push({
        message: 'Catatan ruang lingkup baru tidak boleh kosong.',
        pointer: '/scope',
      })
    } else {
      proposedTerms.scope = trimmedScope
    }
  }

  const validDeliveryDate = validateChangeOfferDeliveryDate(
    payload.deliveryDate,
    projectStartDate,
    fieldErrors,
  )
  if (validDeliveryDate !== undefined) {
    proposedTerms.deliveryDate = validDeliveryDate
  }

  if (
    payload.amount === undefined &&
    payload.scope === undefined &&
    payload.deliveryDate === undefined
  ) {
    fieldErrors.push({
      message: 'Isi minimal satu perubahan (harga baru, ruang lingkup, atau tanggal pengiriman).',
      pointer: '/amount',
    })
  }

  if (fieldErrors.length > 0) {
    throw new ApiError({
      code: 'validation_failed',
      detail: fieldErrors[0]?.message,
      errors: fieldErrors,
      status: 422,
      title: 'Unprocessable Entity',
    })
  }

  return proposedTerms
}

export function sendMockChangeOffer(
  record: MockProjectRecord,
  payload: ChangeOfferTerms,
  nowMs: number,
  changeOfferId: string,
): ChangeOffer {
  assertProjectActive(record.project)

  if (record.project.changeOffers.some(offer => offer.status === 'Pending')) {
    throw new ApiError({
      code: 'change_offer_already_pending',
      detail: 'Hanya satu Penawaran Perubahan yang dapat menunggu keputusan pada satu waktu.',
      status: 409,
      title: 'Conflict',
    })
  }

  const proposedTerms = validateChangeOfferPayload(payload, record.project.currentTerms.startDate)

  const created: ChangeOffer = {
    id: changeOfferId,
    proposedTerms,
    sentAt: new Date(nowMs).toISOString(),
    status: 'Pending',
  }

  record.project = {
    ...record.project,
    changeOffers: [...record.project.changeOffers, created],
  }

  return structuredClone(created)
}

export function decideMockChangeOffer(
  record: MockProjectRecord,
  changeOfferId: string,
  payload: DecideChangeOffer,
  nowMs: number,
): Project {
  assertProjectActive(record.project)

  if (payload.decision !== 'accept' && payload.decision !== 'decline') {
    throw new ApiError({
      code: 'bad_request',
      detail: 'Keputusan Penawaran Perubahan harus accept atau decline.',
      errors: [{ message: 'Keputusan tidak valid.', pointer: '/decision' }],
      status: 400,
      title: 'Bad Request',
    })
  }

  const target = record.project.changeOffers.find(offer => offer.id === changeOfferId)
  if (!target) {
    throw new ApiError({
      code: 'not_found',
      detail: 'Penawaran Perubahan tidak ditemukan pada proyek ini.',
      status: 404,
      title: 'Not Found',
    })
  }

  if (target.status !== 'Pending') {
    throw new ApiError({
      code: 'change_offer_not_pending',
      detail: 'Penawaran Perubahan ini sudah diputuskan sebelumnya.',
      status: 409,
      title: 'Conflict',
    })
  }

  const decidedAt = new Date(nowMs).toISOString()
  const nextStatus = payload.decision === 'accept' ? 'Accepted' : 'Declined'

  const nextCurrentTerms: OfferTerms =
    payload.decision === 'accept'
      ? {
          ...record.project.currentTerms,
          ...(target.proposedTerms.amount !== undefined
            ? { amount: target.proposedTerms.amount }
            : {}),
          ...(target.proposedTerms.scope !== undefined
            ? { scope: target.proposedTerms.scope }
            : {}),
          ...(target.proposedTerms.deliveryDate !== undefined
            ? { deliveryDate: target.proposedTerms.deliveryDate }
            : {}),
        }
      : record.project.currentTerms

  record.project = {
    ...record.project,
    currentTerms: nextCurrentTerms,
    changeOffers: record.project.changeOffers.map(offer =>
      offer.id === changeOfferId
        ? {
            ...offer,
            decidedAt,
            status: nextStatus,
          }
        : offer,
    ),
  }

  return structuredClone(record.project)
}

export function submitMockFinalDelivery(
  record: MockProjectRecord,
  payload: SubmitFinalDelivery,
  pendingProjectUploads: ReadonlyMap<string, PendingProjectUpload>,
  nowMs: number,
  deliveryId: string,
): Project {
  assertProjectActive(record.project)

  if (record.project.finalDelivery?.status === 'Pending') {
    throw new ApiError({
      code: 'final_delivery_pending',
      status: 409,
      title: 'Conflict',
      detail:
        'Sudah ada penyerahan akhir yang menunggu persetujuan klien sehingga penyerahan baru belum dapat dikirim.',
    })
  }

  const trimmedNote = payload.note?.trim()
  if (payload.note !== undefined && (!trimmedNote || trimmedNote.length === 0)) {
    throw new ApiError({
      code: 'validation_failed',
      detail: 'Catatan penyerahan akhir tidak boleh hanya spasi.',
      errors: [{ message: 'Tuliskan catatan penyerahan yang valid.', pointer: '/note' }],
      status: 422,
      title: 'Unprocessable Entity',
    })
  }

  const { files, pending } = claimProjectFiles(
    record.project.id,
    payload.fileIds,
    pendingProjectUploads,
    nowMs,
    true,
  )

  for (const item of pending) {
    item.attached = true
    record.fileUrls.set(item.fileId, item.url)
  }

  record.project = {
    ...record.project,
    status: 'In Review',
    finalDelivery: {
      id: deliveryId,
      files,
      status: 'Pending',
      submittedAt: new Date(nowMs).toISOString(),
      ...(trimmedNote ? { note: trimmedNote } : {}),
    },
  }

  return structuredClone(record.project)
}

export function acceptMockFinalDelivery(
  record: MockProjectRecord,
  payload: AcceptFinalDelivery,
  nowMs: number,
): FinalDeliveryAcceptance {
  // Idempotent repeat acceptance of the already-accepted final delivery
  if (
    record.project.status === 'Completed' &&
    record.project.finalDelivery?.status === 'Accepted' &&
    record.project.finalDelivery.id === payload.deliveryId &&
    record.project.finalDelivery.acceptedAt
  ) {
    return {
      commissionStatus: 'Completed',
      project: structuredClone(record.project as CompletedProject),
    }
  }

  assertProjectActive(record.project)

  const delivery = record.project.finalDelivery
  if (!delivery) {
    throw new ApiError({
      code: 'not_found',
      detail: 'Belum ada penyerahan akhir yang menunggu persetujuan pada proyek ini.',
      status: 404,
      title: 'Not Found',
    })
  }

  if (delivery.id !== payload.deliveryId || delivery.status !== 'Pending') {
    throw new ApiError({
      code: 'final_delivery_stale',
      detail: 'ID penyerahan akhir tidak cocok dengan berkas final terbaru.',
      status: 409,
      title: 'Conflict',
    })
  }

  const acceptedAt = new Date(nowMs).toISOString()
  const completedProject: CompletedProject = {
    ...record.project,
    status: 'Completed',
    finalDelivery: {
      ...delivery,
      acceptedAt,
      status: 'Accepted',
    },
  }

  record.project = completedProject

  return {
    commissionStatus: 'Completed',
    project: structuredClone(completedProject),
  }
}

export function findProjectFileMeta(project: Project, fileId: string): PrivateFile | undefined {
  for (const version of project.workVersions) {
    const found = version.files.find(file => file.id === fileId)
    if (found) {
      return found
    }
  }
  return project.finalDelivery?.files.find(file => file.id === fileId)
}
