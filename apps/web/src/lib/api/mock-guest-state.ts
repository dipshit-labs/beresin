import type {
  Agreement,
  AttachmentContentType,
  BriefAnswer,
  BriefSubmission,
  Clarification,
  ClarificationReply,
  DeclineProposalVersion,
  GuestCommission,
  PresignedUpload,
  PrivateFile,
  Project,
  ProposalAcceptance,
  ProposalVersion,
  Service,
  Workspace,
} from './types'

import { MAX_ATTACHMENT_COUNT, MAX_ATTACHMENT_SIZE_BYTES } from '@/lib/file-validation'

import { ApiError } from './problem'

export const MOCK_PROPOSAL_COMMISSION_ID = '20000000-0000-4000-8000-000000000001'
export const MOCK_CLARIFICATION_COMMISSION_ID = '20000000-0000-4000-8000-000000000002'
export const MOCK_AGREED_COMMISSION_ID = '20000000-0000-4000-8000-000000000011'
export const MOCK_RATE_LIMIT_COMMISSION_ID = '20000000-0000-4000-8000-000000000429'

export const MOCK_PROPOSAL_VERSION_ID = '22000000-0000-4000-8000-000000000001'
export const MOCK_CLARIFICATION_ID = '60000000-0000-4000-8000-000000000001'

export const MOCK_PROPOSAL_TOKEN = 'demo-token-proposal-v1'
export const MOCK_CLARIFICATION_TOKEN = 'demo-token-clarification-v1'
export const MOCK_AGREED_TOKEN = 'demo-token-agreed-v1'
export const MOCK_EXPIRED_TOKEN = 'demo-token-expired'
export const MOCK_USED_TOKEN = 'demo-token-used'
export const MOCK_RATE_LIMIT_TOKEN = 'demo-token-rate-limit'

export const MAGIC_LINK_TTL_MS = 15 * 60 * 1000
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const VALID_ATTACHMENT_TYPES: readonly AttachmentContentType[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]

function isValidEmail(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed || /\s/.test(trimmed)) {
    return false
  }
  const atIndex = trimmed.indexOf('@')
  if (atIndex <= 0 || atIndex !== trimmed.lastIndexOf('@')) {
    return false
  }
  const domain = trimmed.slice(atIndex + 1)
  const dotIndex = domain.lastIndexOf('.')
  return dotIndex > 0 && dotIndex < domain.length - 1
}

export interface PendingBriefUpload {
  readonly claimExpiresAt: string
  readonly claimToken: string
  claimed: boolean
  completed: boolean
  readonly contentType: AttachmentContentType
  readonly fileId: string
  readonly fileName: string
  readonly serviceSlug: string
  readonly sizeBytes: number
  url: string
}

export interface MockMagicTokenRecord {
  readonly commissionId: string
  readonly expiresAt: string
  readonly token: string
  used: boolean
}

export interface MockCommissionRecord {
  commission: GuestCommission
  readonly fileUrls: Map<string, string>
}

export function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

export function createMockSvgDataUrl(title: string, subtitle: string, accentHex: string): string {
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

function addDaysIsoDate(baseMs: number, days: number): string {
  const d = new Date(baseMs + days * 24 * 60 * 60 * 1000)
  return d.toISOString().slice(0, 10)
}

export function createInitialMockCommissions(nowMs: number): Map<string, MockCommissionRecord> {
  const map = new Map<string, MockCommissionRecord>()

  const proposalFileId = '26000000-0000-4000-8000-000000000001'
  const proposalStartDate = addDaysIsoDate(nowMs, 4)
  const proposalDeliveryDate = addDaysIsoDate(nowMs, 11)
  const proposalCommission: GuestCommission = {
    id: MOCK_PROPOSAL_COMMISSION_ID,
    serviceTitle: 'Ilustrasi Avatar Karakter',
    status: 'Open',
    activeProposalVersion: {
      id: MOCK_PROPOSAL_VERSION_ID,
      expiresAt: new Date(nowMs + 72 * 60 * 60 * 1000).toISOString(),
      sentAt: new Date(nowMs - 60 * 60 * 1000).toISOString(),
      status: 'Valid',
      version: 1,
      terms: {
        amount: 350_000,
        currency: 'IDR',
        deliverables: ['Satu berkas PNG 2048 × 2048 piksel', 'Versi latar transparan PNG'],
        deliveryDate: proposalDeliveryDate,
        extraRevisionPrice: 75_000,
        includedRevisions: 2,
        milestoneLabels: ['Sketsa', 'Pewarnaan', 'Penyerahan'],
        scope: 'Ilustrasi setengah badan satu karakter bergaya editorial dengan latar warna polos.',
        startDate: proposalStartDate,
        usageRights: 'Personal',
        usageRightsTerms: 'Untuk avatar pribadi dan profil non-komersial.',
        terms:
          'Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien.',
      },
    },
    brief: {
      budget: { amount: 400_000, currency: 'IDR' },
      clientEmail: 'dina.demo@example.com',
      clientName: 'Dina Maharani',
      preferredDeadline: proposalDeliveryDate,
      submittedAt: new Date(nowMs - 4 * 60 * 60 * 1000).toISOString(),
      version: 1,
      answers: [
        {
          type: 'single_choice',
          prompt: 'Apakah ilustrasi ini untuk penggunaan pribadi atau komersial?',
          questionKey: 'tujuan-penggunaan',
          value: 'Pribadi',
        },
      ],
      attachments: [
        {
          id: proposalFileId,
          contentType: 'image/png',
          fileName: 'referensi-palet-dina.png',
          sizeBytes: 342_500,
        },
      ],
      description:
        'Ilustrasi setengah badan satu karakter bergaya kasual dengan latar warna polos untuk avatar pribadi di media sosial.',
    },
  }
  map.set(MOCK_PROPOSAL_COMMISSION_ID, {
    commission: proposalCommission,
    fileUrls: new Map([
      [
        proposalFileId,
        createMockSvgDataUrl('Referensi Palet Dina', 'Lampiran brief privat PNG', '#2563eb'),
      ],
    ]),
  })

  const clarificationFileId = '26000000-0000-4000-8000-000000000002'
  const clarificationDeadline = addDaysIsoDate(nowMs, 7)
  const clarificationCommission: GuestCommission = {
    id: MOCK_CLARIFICATION_COMMISSION_ID,
    serviceTitle: 'Ilustrasi Maskot Brand',
    status: 'Open',
    brief: {
      answers: [],
      budget: { amount: 1_000_000, currency: 'IDR' },
      clientEmail: 'bagas.demo@example.com',
      clientName: 'Bagas Wijaya',
      preferredDeadline: clarificationDeadline,
      submittedAt: new Date(nowMs - 2 * 60 * 60 * 1000).toISOString(),
      version: 1,
      attachments: [
        {
          id: clarificationFileId,
          contentType: 'application/pdf',
          fileName: 'panduan-kedai-kopi.pdf',
          sizeBytes: 1_240_000,
        },
      ],
      description:
        'Butuh ilustrasi maskot karakter untuk pembukaan kedai kopi minggu depan. Belum pasti apakah juga akan dipakai di iklan berbayar atau kemasan cetak.',
    },
    clarification: {
      id: MOCK_CLARIFICATION_ID,
      askedAt: new Date(nowMs - 90 * 60 * 1000).toISOString(),
      status: 'Pending',
      questions: [
        {
          questionId: '70000000-0000-4000-8000-000000000001',
          topic: 'UsageRights',
          question:
            'Apakah ilustrasi maskot ini untuk penggunaan pribadi atau promosi bisnis? Jika komersial, apakah mencakup iklan berbayar atau kemasan cetak?',
        },
        {
          questionId: '70000000-0000-4000-8000-000000000002',
          topic: 'Deliverables',
          question:
            'Format berkas akhir apa yang Anda butuhkan (misalnya PNG transparan saja atau juga PDF siap cetak)?',
        },
      ],
    },
  }
  map.set(MOCK_CLARIFICATION_COMMISSION_ID, {
    commission: clarificationCommission,
    fileUrls: new Map([
      [
        clarificationFileId,
        createMockSvgDataUrl('Panduan Kedai Kopi', 'Lampiran brief privat PDF', '#0f766e'),
      ],
    ]),
  })

  const agreedStart = addDaysIsoDate(nowMs, -2)
  const agreedDelivery = addDaysIsoDate(nowMs, 9)
  const agreedTerms = {
    amount: 1_600_000,
    currency: 'IDR',
    deliverables: ['Poster digital 1080 × 1350', 'PDF siap cetak A3 CMYK'],
    deliveryDate: agreedDelivery,
    extraRevisionPrice: 75_000,
    includedRevisions: 2,
    milestoneLabels: ['Arahan visual', 'Tata letak', 'Finalisasi cetak'],
    scope: 'Poster utama festival kampus versi digital dan siap cetak A3.',
    startDate: agreedStart,
    terms: 'Sesuai ketentuan standar layanan demo.',
    usageRights: 'Commercial' as const,
    usageRightsTerms: 'Untuk publikasi media sosial acara dan cetak A3 di area kampus.',
  }
  const agreedCommission: GuestCommission = {
    id: MOCK_AGREED_COMMISSION_ID,
    serviceTitle: 'Desain Poster & Key Visual Acara',
    status: 'Agreed',
    agreement: {
      id: '24000000-0000-4000-8000-000000000011',
      acceptedAt: new Date(nowMs - 36 * 60 * 60 * 1000).toISOString(),
      commissionId: MOCK_AGREED_COMMISSION_ID,
      proposalVersionId: '22000000-0000-4000-8000-000000000011',
      terms: agreedTerms,
    },
    brief: {
      attachments: [],
      clientEmail: 'raka.demo@example.com',
      clientName: 'Raka Pratama',
      description: 'Key visual festival musik kampus untuk publikasi Instagram dan cetak A3.',
      preferredDeadline: agreedDelivery,
      submittedAt: new Date(nowMs - 48 * 60 * 60 * 1000).toISOString(),
      version: 1,
      answers: [
        {
          type: 'single_choice',
          prompt: 'Format utama poster yang dibutuhkan?',
          questionKey: 'format-tayang',
          value: 'Digital dan cetak',
        },
      ],
    },
    project: {
      id: '25000000-0000-4000-8000-000000000011',
      changeOffers: [],
      commissionId: MOCK_AGREED_COMMISSION_ID,
      currentTerms: agreedTerms,
      revisionLimitReached: false,
      status: 'In Progress',
      usedRevisions: 0,
      workVersions: [],
      milestones: [
        { id: '27000000-0000-4000-8000-000000000001', label: 'Arahan visual', status: 'Done' },
        { id: '27000000-0000-4000-8000-000000000002', label: 'Tata letak', status: 'In Progress' },
        {
          id: '27000000-0000-4000-8000-000000000003',
          label: 'Finalisasi cetak',
          status: 'Pending',
        },
      ],
    },
  }
  map.set(MOCK_AGREED_COMMISSION_ID, {
    commission: agreedCommission,
    fileUrls: new Map(),
  })

  return map
}

export function createInitialMockTokens(nowMs: number): Map<string, MockMagicTokenRecord> {
  const expiresAt = new Date(nowMs + MAGIC_LINK_TTL_MS).toISOString()
  return new Map<string, MockMagicTokenRecord>([
    [
      MOCK_PROPOSAL_TOKEN,
      {
        commissionId: MOCK_PROPOSAL_COMMISSION_ID,
        expiresAt,
        token: MOCK_PROPOSAL_TOKEN,
        used: false,
      },
    ],
    [
      MOCK_CLARIFICATION_TOKEN,
      {
        commissionId: MOCK_CLARIFICATION_COMMISSION_ID,
        expiresAt,
        token: MOCK_CLARIFICATION_TOKEN,
        used: false,
      },
    ],
    [
      MOCK_AGREED_TOKEN,
      { commissionId: MOCK_AGREED_COMMISSION_ID, expiresAt, token: MOCK_AGREED_TOKEN, used: false },
    ],
  ])
}

export function validateBriefUploadRequest(payload: {
  readonly contentType: string
  readonly fileName: string
  readonly sizeBytes: number
}): void {
  if (!payload.fileName.trim() || payload.fileName.length > 255) {
    throw new ApiError({
      code: 'validation_failed',
      detail: 'Nama berkas referensi wajib diisi (maks. 255 karakter).',
      errors: [{ message: 'Nama berkas tidak valid.', pointer: '/fileName' }],
      status: 422,
      title: 'Unprocessable Entity',
    })
  }
  if (!VALID_ATTACHMENT_TYPES.includes(payload.contentType as AttachmentContentType)) {
    throw new ApiError({
      code: 'upload_invalid_media_type',
      detail: 'Format berkas referensi harus PNG, JPG, WebP, atau PDF.',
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
      detail: 'Ukuran berkas referensi harus antara 1 B hingga 10 MB.',
      errors: [{ message: 'Ukuran maksimal 10 MB.', pointer: '/sizeBytes' }],
      status: 422,
      title: 'Unprocessable Entity',
    })
  }
}

export function validateBriefSubmissionPayload(
  payload: BriefSubmission,
  service: Service,
  workspace: Workspace,
  pendingBriefUploads: ReadonlyMap<string, PendingBriefUpload>,
  nowMs: number,
): {
  readonly answers: BriefAnswer[]
  readonly attachments: PrivateFile[]
  readonly claimedUploads: PendingBriefUpload[]
} {
  const fieldErrors: { message: string; pointer: string }[] = []

  if (!payload.clientName.trim()) {
    fieldErrors.push({ message: 'Nama lengkap wajib diisi.', pointer: '/clientName' })
  }
  if (!isValidEmail(payload.clientEmail)) {
    fieldErrors.push({ message: 'Masukkan alamat email yang valid.', pointer: '/clientEmail' })
  }
  if (!payload.description.trim()) {
    fieldErrors.push({ message: 'Deskripsi proyek wajib diisi.', pointer: '/description' })
  }
  if (
    payload.preferredDeadline !== undefined &&
    !DATE_ONLY_PATTERN.test(payload.preferredDeadline)
  ) {
    fieldErrors.push({
      message: 'Format tenggat pilihan harus YYYY-MM-DD.',
      pointer: '/preferredDeadline',
    })
  }
  if (payload.budget !== undefined) {
    if (!Number.isInteger(payload.budget.amount) || payload.budget.amount < 0) {
      fieldErrors.push({
        message: 'Anggaran pilihan harus berupa angka bulat >= 0.',
        pointer: '/budget/amount',
      })
    }
    if (payload.budget.currency !== workspace.currency) {
      fieldErrors.push({
        message: `Mata uang anggaran harus sesuai mata uang layanan (${workspace.currency}).`,
        pointer: '/budget/currency',
      })
    }
  }

  const resolvedAnswers = validateSubmissionAnswers(payload, service, fieldErrors)
  const { attachments, claimedUploads } = validateSubmissionAttachments(
    payload,
    service.slug,
    pendingBriefUploads,
    nowMs,
    fieldErrors,
  )

  if (fieldErrors.length > 0) {
    throw new ApiError({
      code: 'validation_failed',
      detail: fieldErrors[0]?.message,
      errors: fieldErrors,
      status: 422,
      title: 'Unprocessable Entity',
    })
  }

  return { answers: resolvedAnswers, attachments, claimedUploads }
}

function validateSubmissionAnswers(
  payload: BriefSubmission,
  service: Service,
  fieldErrors: { message: string; pointer: string }[],
): BriefAnswer[] {
  const submitted = payload.answers ?? []
  const questionByKey = new Map(service.briefQuestions.map(q => [q.key, q]))
  const seenKeys = new Set<string>()
  const resolved: BriefAnswer[] = []

  submitted.forEach((item, index) => {
    const question = questionByKey.get(item.questionKey)
    if (!question) {
      fieldErrors.push({
        message: `Pertanyaan "${item.questionKey}" tidak terdaftar pada layanan ini.`,
        pointer: `/answers/${index}/questionKey`,
      })
      return
    }
    if (seenKeys.has(item.questionKey)) {
      fieldErrors.push({
        message: `Jawaban untuk "${item.questionKey}" tidak boleh duplikat.`,
        pointer: `/answers/${index}/questionKey`,
      })
      return
    }
    seenKeys.add(item.questionKey)

    const normalizedValue = question.type === 'single_choice' ? item.value : item.value.trim()
    if (normalizedValue.length === 0) {
      fieldErrors.push({
        message: 'Jawaban tidak boleh kosong.',
        pointer: `/answers/${index}/value`,
      })
      return
    }
    if (question.type === 'single_choice' && !question.options.includes(normalizedValue)) {
      fieldErrors.push({
        message: 'Pilihan jawaban tidak tersedia pada opsi layanan.',
        pointer: `/answers/${index}/value`,
      })
      return
    }
    resolved.push({
      type: question.type,
      prompt: question.prompt,
      questionKey: question.key,
      value: normalizedValue,
    })
  })

  for (const question of service.briefQuestions) {
    if (question.required && !seenKeys.has(question.key)) {
      fieldErrors.push({
        message: `Jawaban untuk "${question.prompt}" wajib diisi.`,
        pointer: `/answers/${question.key}`,
      })
    }
  }

  return resolved
}

function validateSubmissionAttachments(
  payload: BriefSubmission,
  serviceSlug: string,
  pendingBriefUploads: ReadonlyMap<string, PendingBriefUpload>,
  nowMs: number,
  fieldErrors: { message: string; pointer: string }[],
): { readonly attachments: PrivateFile[]; readonly claimedUploads: PendingBriefUpload[] } {
  const claims = payload.attachments ?? []
  if (claims.length > MAX_ATTACHMENT_COUNT) {
    fieldErrors.push({
      message: `Maksimal ${MAX_ATTACHMENT_COUNT} lampiran referensi diperbolehkan.`,
      pointer: '/attachments',
    })
    return { attachments: [], claimedUploads: [] }
  }

  const seenIds = new Set<string>()
  const attachments: PrivateFile[] = []
  const claimedUploads: PendingBriefUpload[] = []

  claims.forEach((claim, index) => {
    if (seenIds.has(claim.fileId)) {
      fieldErrors.push({
        message: 'Lampiran referensi tidak boleh duplikat.',
        pointer: `/attachments/${index}/fileId`,
      })
      return
    }
    seenIds.add(claim.fileId)

    const pending = pendingBriefUploads.get(claim.fileId)
    if (
      !pending ||
      pending.claimToken !== claim.claimToken ||
      pending.serviceSlug !== serviceSlug ||
      pending.claimed
    ) {
      throw new ApiError({
        code: 'brief_upload_claim_invalid',
        detail: 'Token klaim lampiran tidak valid atau sudah digunakan.',
        status: 422,
        title: 'Unprocessable Entity',
      })
    }
    if (Date.parse(pending.claimExpiresAt) <= nowMs) {
      throw new ApiError({
        code: 'brief_upload_claim_expired',
        detail: 'Reservasi lampiran referensi telah kedaluwarsa.',
        status: 422,
        title: 'Unprocessable Entity',
      })
    }
    if (!pending.completed) {
      throw new ApiError({
        code: 'upload_incomplete',
        detail: 'Lampiran referensi belum selesai diunggah.',
        status: 422,
        title: 'Unprocessable Entity',
      })
    }

    claimedUploads.push(pending)
    attachments.push({
      id: pending.fileId,
      contentType: pending.contentType,
      fileName: pending.fileName,
      sizeBytes: pending.sizeBytes,
    })
  })

  return { attachments, claimedUploads }
}

export function expireActiveProposalIfNeeded(
  commission: GuestCommission,
  nowMs: number,
): GuestCommission {
  if (
    commission.status === 'Open' &&
    commission.activeProposalVersion &&
    Date.parse(commission.activeProposalVersion.expiresAt) <= nowMs
  ) {
    const { activeProposalVersion: _expired, ...rest } = commission
    return rest
  }
  return commission
}

export function applyClarificationReply(
  commission: GuestCommission,
  payload: ClarificationReply,
  nowMs: number,
): { readonly nextClarification: Clarification; readonly nextCommission: GuestCommission } {
  if (
    commission.status !== 'Open' ||
    !commission.clarification ||
    commission.clarification.status !== 'Pending' ||
    commission.clarification.id !== payload.clarificationId
  ) {
    throw new ApiError({
      code: 'clarification_not_pending',
      detail: 'Klarifikasi sudah tidak menunggu balasan atau komisi sudah tidak terbuka.',
      status: 409,
      title: 'Conflict',
    })
  }

  if (payload.answers.length === 0) {
    throw new ApiError({
      code: 'validation_failed',
      detail: 'Isi minimal satu jawaban klarifikasi sebelum mengirim.',
      errors: [{ message: 'Minimal satu jawaban wajib diisi.', pointer: '/answers' }],
      status: 422,
      title: 'Unprocessable Entity',
    })
  }

  const validQuestionIds = new Set(commission.clarification.questions.map(q => q.questionId))
  const seenIds = new Set<string>()
  const normalizedAnswers = payload.answers.map((item, index) => {
    if (!validQuestionIds.has(item.questionId)) {
      throw new ApiError({
        code: 'validation_failed',
        detail: 'Pertanyaan klarifikasi tidak ditemukan.',
        status: 422,
        title: 'Unprocessable Entity',
        errors: [
          {
            message: 'ID pertanyaan tidak valid untuk klarifikasi ini.',
            pointer: `/answers/${index}/questionId`,
          },
        ],
      })
    }
    if (seenIds.has(item.questionId)) {
      throw new ApiError({
        code: 'validation_failed',
        detail: 'Jawaban untuk pertanyaan yang sama tidak boleh duplikat.',
        errors: [{ message: 'ID pertanyaan duplikat.', pointer: `/answers/${index}/questionId` }],
        status: 422,
        title: 'Unprocessable Entity',
      })
    }
    seenIds.add(item.questionId)
    const trimmed = item.answer.trim()
    if (!trimmed) {
      throw new ApiError({
        code: 'validation_failed',
        detail: 'Teks jawaban klarifikasi tidak boleh kosong.',
        errors: [{ message: 'Jawaban tidak boleh kosong.', pointer: `/answers/${index}/answer` }],
        status: 422,
        title: 'Unprocessable Entity',
      })
    }
    return { answer: trimmed, questionId: item.questionId }
  })

  const nextClarification: Clarification = {
    ...commission.clarification,
    answeredAt: new Date(nowMs).toISOString(),
    answers: normalizedAnswers,
    status: 'Answered',
  }

  return {
    nextClarification,
    nextCommission: {
      ...commission,
      clarification: nextClarification,
    },
  }
}

export function applyProposalDecline(
  commission: GuestCommission,
  proposalVersionId: string,
  payload: DeclineProposalVersion,
  nowMs: number,
): { readonly declined: ProposalVersion; readonly nextCommission: GuestCommission } {
  const checked = expireActiveProposalIfNeeded(commission, nowMs)
  if (
    checked.status !== 'Open' ||
    !checked.activeProposalVersion ||
    checked.activeProposalVersion.id !== proposalVersionId
  ) {
    throw new ApiError({
      code: 'proposal_version_not_valid',
      detail: 'Versi proposal ini tidak lagi berlaku untuk ditolak atau diminta perubahannya.',
      status: 409,
      title: 'Conflict',
    })
  }

  const trimmedNote = payload.note?.trim()
  if (payload.decision === 'RequestChanges' && (!trimmedNote || trimmedNote.length === 0)) {
    throw new ApiError({
      code: 'validation_failed',
      detail: 'Catatan perubahan wajib diisi saat memilih Minta perubahan.',
      errors: [{ message: 'Tuliskan catatan perubahan yang diinginkan.', pointer: '/note' }],
      status: 422,
      title: 'Unprocessable Entity',
    })
  }
  if (trimmedNote && trimmedNote.length > 1000) {
    throw new ApiError({
      code: 'validation_failed',
      detail: 'Catatan maksimal 1.000 karakter.',
      errors: [{ message: 'Catatan terlalu panjang (maks. 1.000 karakter).', pointer: '/note' }],
      status: 422,
      title: 'Unprocessable Entity',
    })
  }

  const declinedAt = new Date(nowMs).toISOString()
  const decline =
    payload.decision === 'RequestChanges'
      ? { decision: 'RequestChanges' as const, declinedAt, note: trimmedNote! }
      : {
          decision: 'Decline' as const,
          declinedAt,
          ...(trimmedNote ? { note: trimmedNote } : {}),
        }

  const declined: ProposalVersion = {
    ...checked.activeProposalVersion,
    decline,
    status: 'Declined',
  }

  const { activeProposalVersion: _removed, ...rest } = checked
  return {
    declined,
    nextCommission: rest,
  }
}

export function applyProposalAccept(
  commission: GuestCommission,
  proposalVersionId: string,
  nowMs: number,
  generateId: () => string,
): { readonly acceptance: ProposalAcceptance; readonly nextCommission: GuestCommission } {
  // Idempotent repeat acceptance for the already-accepted version
  if (
    commission.status === 'Agreed' &&
    commission.agreement?.proposalVersionId === proposalVersionId &&
    commission.project
  ) {
    return {
      nextCommission: commission,
      acceptance: {
        agreement: structuredClone(commission.agreement),
        project: structuredClone(commission.project),
      },
    }
  }

  const checked = expireActiveProposalIfNeeded(commission, nowMs)
  if (
    checked.status !== 'Open' ||
    !checked.activeProposalVersion ||
    checked.activeProposalVersion.id !== proposalVersionId
  ) {
    throw new ApiError({
      code: 'proposal_version_not_valid',
      detail: 'Versi proposal ini tidak lagi berlaku untuk diterima.',
      status: 409,
      title: 'Conflict',
    })
  }

  const active = checked.activeProposalVersion
  const acceptedAt = new Date(nowMs).toISOString()
  const agreement: Agreement = {
    id: generateId(),
    acceptedAt,
    commissionId: checked.id,
    proposalVersionId: active.id,
    terms: structuredClone(active.terms),
  }

  const project: Project = {
    id: generateId(),
    changeOffers: [],
    commissionId: checked.id,
    currentTerms: structuredClone(active.terms),
    revisionLimitReached: false,
    status: 'To Do',
    usedRevisions: 0,
    workVersions: [],
    milestones: active.terms.milestoneLabels.map(label => ({
      id: generateId(),
      label,
      status: 'Pending',
    })),
  }

  const { activeProposalVersion: _accepted, ...rest } = checked
  const nextCommission: GuestCommission = {
    ...rest,
    agreement,
    project,
    status: 'Agreed',
  }

  return {
    acceptance: { agreement, project },
    nextCommission,
  }
}

export function buildBriefUploadReservation(
  fileId: string,
  claimToken: string,
  contentType: AttachmentContentType,
  nowMs: number,
): {
  readonly claimExpiresAt: string
  readonly claimToken: string
  readonly upload: PresignedUpload
} {
  return {
    claimExpiresAt: new Date(nowMs + MAGIC_LINK_TTL_MS).toISOString(),
    claimToken,
    upload: {
      expiresAt: new Date(nowMs + 10 * 60 * 1000).toISOString(),
      fileId,
      url: `https://mock-r2.beresin.local/briefs/${fileId}`,
      headers: {
        'Content-Type': contentType,
        'X-Beresin-Mock-Upload': 'true',
      },
    },
  }
}

const MOCK_GUEST_STATE_STORAGE_KEY = 'beresin.mock.guest_state'

export interface PersistedMockGuestState {
  readonly commissions: Map<string, MockCommissionRecord>
  readonly idCounter: number
  readonly magicTokens: Map<string, MockMagicTokenRecord>
  readonly restoredFromStorage?: boolean
  readonly tokenCounter: number
  readonly verifiedCommissions: Set<string>
}

interface SerializedMockGuestState {
  readonly commissions: readonly {
    readonly id: string
    readonly commission: GuestCommission
    readonly fileUrls: readonly (readonly [string, string])[]
  }[]
  readonly idCounter: number
  readonly magicTokens: readonly MockMagicTokenRecord[]
  readonly tokenCounter: number
  readonly verifiedCommissions: readonly string[]
}

function isSerializedState(value: unknown): value is SerializedMockGuestState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const candidate = value as Partial<SerializedMockGuestState>
  return (
    Array.isArray(candidate.commissions) &&
    Array.isArray(candidate.magicTokens) &&
    Array.isArray(candidate.verifiedCommissions) &&
    typeof candidate.idCounter === 'number' &&
    typeof candidate.tokenCounter === 'number'
  )
}

function serializeMockGuestState(
  state: PersistedMockGuestState,
  stripLargeDataUrls: boolean,
): SerializedMockGuestState {
  const commissions = [...state.commissions.entries()].map(([id, record]) => {
    const fileUrls = [...record.fileUrls.entries()].map(([fileId, url]): [string, string] => {
      if (!stripLargeDataUrls || url.length <= 8192) {
        return [fileId, url]
      }
      const fileMeta =
        record.commission.brief.attachments.find(item => item.id === fileId) ??
        record.commission.project?.workVersions
          .flatMap(version => version.files)
          .find(item => item.id === fileId) ??
        record.commission.project?.finalDelivery?.files.find(item => item.id === fileId)
      const fallbackUrl = createMockSvgDataUrl(
        fileMeta?.fileName ?? 'Lampiran privat',
        'Lampiran referensi privat',
        '#2563eb',
      )
      return [fileId, fallbackUrl]
    })
    return { id, commission: record.commission, fileUrls }
  })

  return {
    commissions,
    idCounter: state.idCounter,
    magicTokens: [...state.magicTokens.values()],
    tokenCounter: state.tokenCounter,
    verifiedCommissions: [...state.verifiedCommissions],
  }
}

/**
 * Load persisted mock guest workflow state (commissions, tokens, verified grants, and monotonic ID
 * counters) together from `sessionStorage` so verified grants never outlive or collide with their
 * Commission records across reloads.
 */
export function loadPersistedMockGuestState(nowMs: number): PersistedMockGuestState {
  const fallback = (): PersistedMockGuestState => ({
    commissions: createInitialMockCommissions(nowMs),
    idCounter: 1,
    magicTokens: createInitialMockTokens(nowMs),
    restoredFromStorage: false,
    tokenCounter: 1,
    verifiedCommissions: new Set<string>(),
  })

  if (typeof globalThis.window === 'undefined') {
    return fallback()
  }

  try {
    const raw = globalThis.window.sessionStorage.getItem(MOCK_GUEST_STATE_STORAGE_KEY)
    if (!raw) {
      return fallback()
    }
    const parsed: unknown = JSON.parse(raw)
    if (!isSerializedState(parsed)) {
      return fallback()
    }

    const commissions = new Map<string, MockCommissionRecord>()
    for (const entry of parsed.commissions) {
      commissions.set(entry.id, {
        commission: entry.commission,
        fileUrls: new Map(entry.fileUrls),
      })
    }

    const magicTokens = new Map<string, MockMagicTokenRecord>()
    for (const tokenRec of parsed.magicTokens) {
      magicTokens.set(tokenRec.token, { ...tokenRec })
    }

    const verifiedCommissions = new Set<string>(
      parsed.verifiedCommissions.filter(id => commissions.has(id)),
    )

    return {
      commissions,
      idCounter: Math.max(1, Math.floor(parsed.idCounter)),
      magicTokens,
      restoredFromStorage: true,
      tokenCounter: Math.max(1, Math.floor(parsed.tokenCounter)),
      verifiedCommissions,
    }
  } catch {
    return fallback()
  }
}

export function savePersistedMockGuestState(state: PersistedMockGuestState): void {
  if (typeof globalThis.window === 'undefined') {
    return
  }
  try {
    globalThis.window.sessionStorage.setItem(
      MOCK_GUEST_STATE_STORAGE_KEY,
      JSON.stringify(serializeMockGuestState(state, false)),
    )
  } catch {
    try {
      globalThis.window.sessionStorage.setItem(
        MOCK_GUEST_STATE_STORAGE_KEY,
        JSON.stringify(serializeMockGuestState(state, true)),
      )
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }
}
