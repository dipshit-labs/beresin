import type {
  ActiveProposalVersion,
  AgentRun,
  ApplyRecommendation,
  Clarification,
  DesignerCommission,
  Draft,
  DraftTerms,
  DraftWrite,
  GuestCommission,
  Hold,
  Inbox,
  InboxItem,
  ProposalAcceptance,
  ProposalDeclineSummary,
  ProposalVersion,
  Recommendation,
  SendProposalVersion,
  SentOfferTerms,
  ToolCall,
  Workspace,
} from './types'

import {
  createMockSvgDataUrl,
  MOCK_AGREED_COMMISSION_ID,
  MOCK_CLARIFICATION_COMMISSION_ID,
  MOCK_CLARIFICATION_ID,
  MOCK_PROPOSAL_COMMISSION_ID,
  MOCK_PROPOSAL_VERSION_ID,
} from './mock-guest-state'
import { ApiError } from './problem'

export const MOCK_OVER_CAPACITY_COMMISSION_ID = '20000000-0000-4000-8000-000000000003'
export const MOCK_LIVE_POLLING_COMMISSION_ID = '20000000-0000-4000-8000-000000000004'
export const MOCK_FAILED_ANALYSIS_COMMISSION_ID = '20000000-0000-4000-8000-000000000005'
export const MOCK_CLOSED_COMMISSION_ID = '20000000-0000-4000-8000-000000000006'

const SERVICE_AVATAR_ID = '11000000-0000-4000-8000-000000000001'
const SERVICE_MASCOT_ID = '11000000-0000-4000-8000-000000000002'
const SERVICE_POSTER_ID = '11000000-0000-4000-8000-000000000003'

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export interface MockPollingPlan {
  readonly mode: 'complete' | 'fail'
  readonly nextDraftTerms?: DraftTerms
  readonly nextRecommendation?: Recommendation
  pollCount: number
}

export interface MockDesignerCommissionRecord {
  analysis: AgentRun
  commission: DesignerCommission
  readonly fileUrls: Map<string, string>
  pollingPlan: MockPollingPlan | null
}

interface SeededExternalCommitment {
  readonly endDate: string
  readonly kind: 'Hold' | 'Project'
  readonly startDate: string
}

function getSeededExternalCommitments(nowMs: number): readonly SeededExternalCommitment[] {
  return [
    // Active Demo Project 2 (Nadia Kusuma) from apps/api/internal/seed/seed.go
    { endDate: addDaysIsoDate(nowMs, 12), kind: 'Project', startDate: addDaysIsoDate(nowMs, 0) },
    // Active Hold from an existing open proposal overlapping Sinta's default window
    { endDate: addDaysIsoDate(nowMs, 8), kind: 'Hold', startDate: addDaysIsoDate(nowMs, 2) },
  ]
}

function datesOverlapInclusive(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return aStart <= bEnd && bStart <= aEnd
}

export interface ActiveProjectDateWindow {
  readonly deliveryDate?: string
  readonly startDate?: string
}

function classifyCommissionOverlap(
  comm: DesignerCommission,
  startDate: string,
  deliveryDate: string,
  activeProjectWindow?: ActiveProjectDateWindow,
): 'Hold' | 'Project' | null {
  if (comm.status === 'Agreed') {
    const projStart =
      activeProjectWindow?.startDate ?? comm.agreement?.terms.startDate ?? comm.hold?.startDate
    const projEnd =
      activeProjectWindow?.deliveryDate ??
      comm.agreement?.terms.deliveryDate ??
      comm.hold?.deliveryDate
    if (
      projStart &&
      projEnd &&
      datesOverlapInclusive(startDate, deliveryDate, projStart, projEnd)
    ) {
      return 'Project'
    }
    return null
  }

  if (
    comm.status === 'Open' &&
    comm.hold?.status === 'Active' &&
    datesOverlapInclusive(startDate, deliveryDate, comm.hold.startDate, comm.hold.deliveryDate)
  ) {
    return 'Hold'
  }
  return null
}

function calculateOverlappingCapacity(
  targetCommissionId: string,
  startDate: string,
  deliveryDate: string,
  allRecords: ReadonlyMap<string, MockDesignerCommissionRecord>,
  nowMs: number,
  activeProjectWindows?: ReadonlyMap<string, ActiveProjectDateWindow>,
): { readonly overlappingHolds: number; readonly overlappingProjects: number } {
  let overlappingProjects = 0
  let overlappingHolds = 0

  for (const extra of getSeededExternalCommitments(nowMs)) {
    if (!datesOverlapInclusive(startDate, deliveryDate, extra.startDate, extra.endDate)) {
      continue
    }
    if (extra.kind === 'Project') {
      overlappingProjects += 1
    } else {
      overlappingHolds += 1
    }
  }

  for (const item of allRecords.values()) {
    expireDesignerProposalsIfNeeded(item, nowMs)
    if (item.commission.id === targetCommissionId) {
      continue
    }
    const kind = classifyCommissionOverlap(
      item.commission,
      startDate,
      deliveryDate,
      activeProjectWindows?.get(item.commission.id),
    )
    if (kind === 'Project') {
      overlappingProjects += 1
    } else if (kind === 'Hold') {
      overlappingHolds += 1
    }
  }

  return { overlappingHolds, overlappingProjects }
}

function addDaysIsoDate(baseMs: number, days: number): string {
  const date = new Date(baseMs + days * 24 * 60 * 60 * 1000)
  return date.toISOString().slice(0, 10)
}

function buildStandardCompletedToolCalls(
  prefix: string,
  overlapCount: number,
  warningCodes: readonly ToolCall['warningCodes'][number][] = [],
): ToolCall[] {
  return [
    {
      durationMs: 14,
      inputSummary: { kind: 'BriefRevision' },
      outputSummary: { kind: 'BriefMetadata', recordCount: 1 },
      status: 'Succeeded',
      toolCallId: `${prefix}01`,
      toolName: 'ReadBrief',
      warningCodes: [],
    },
    {
      durationMs: 11,
      inputSummary: { kind: 'ServiceRules' },
      outputSummary: { kind: 'PolicyMetadata', recordCount: 1 },
      status: 'Succeeded',
      toolCallId: `${prefix}02`,
      toolName: 'ReadServicePolicy',
      warningCodes: [],
    },
    {
      durationMs: 9,
      inputSummary: { kind: 'ServiceRules' },
      outputSummary: { kind: 'PricingRules', recordCount: 1 },
      status: 'Succeeded',
      toolCallId: `${prefix}03`,
      toolName: 'ReadStructuredPricing',
      warningCodes: [],
    },
    {
      durationMs: 12,
      inputSummary: { kind: 'ScheduleWindow' },
      outputSummary: { kind: 'WorkingHours', recordCount: 5 },
      status: 'Succeeded',
      toolCallId: `${prefix}04`,
      toolName: 'ReadWorkingHours',
      warningCodes: [],
    },
    {
      durationMs: 18,
      inputSummary: { kind: 'ScheduleWindow' },
      outputSummary: { kind: 'ActiveCommitments', recordCount: overlapCount },
      status: 'Succeeded',
      toolCallId: `${prefix}05`,
      toolName: 'ReadWorkload',
      warningCodes: [],
    },
    {
      durationMs: 7,
      inputSummary: { kind: 'QuoteInputs' },
      outputSummary: { kind: 'QuoteBreakdown' },
      status: 'Succeeded',
      toolCallId: `${prefix}06`,
      toolName: 'CalculateQuote',
      warningCodes: [],
    },
    {
      durationMs: 15,
      inputSummary: { kind: 'ScheduleWindow' },
      outputSummary: { kind: 'OverlappingCommitments', recordCount: overlapCount },
      status: 'Succeeded',
      toolCallId: `${prefix}07`,
      toolName: 'CheckCapacity',
      warningCodes,
    },
  ]
}

function buildDinaRecord(nowMs: number): MockDesignerCommissionRecord {
  const fileId = '26000000-0000-4000-8000-000000000001'
  const runId = '30000000-0000-4000-8000-000000000001'
  const startDate = addDaysIsoDate(nowMs, 13)
  const deliveryDate = addDaysIsoDate(nowMs, 20)
  const refDate = addDaysIsoDate(nowMs, 0)
  const projected = addDaysIsoDate(nowMs, 7)

  const aiSnapshot: Recommendation = {
    runId,
    unknowns: [],
    warnings: [],
    quote: {
      addOns: [],
      baseAmount: 350_000,
      currency: 'IDR',
      rushFeeAmount: 0,
      totalAmount: 350_000,
      usageRightsAmount: 0,
    },
    recommendation: {
      milestoneLabels: ['Sketsa', 'Pewarnaan', 'Penyerahan'],
      revisions: { extraRevisionPrice: 75_000, includedRevisions: 2 },
      scope: {
        deliverables: ['Satu berkas PNG 2048 × 2048 piksel', 'Versi latar transparan PNG'],
        exclusions: ['Berkas sumber berlapis (.psd/.clip)'],
        description:
          'Ilustrasi setengah badan satu karakter bergaya editorial dengan latar warna polos.',
      },
      servicePolicyTerms:
        'Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien.',
      summary:
        'Ilustrasi satu karakter untuk avatar pribadi. Target klien sesuai estimasi pengerjaan tanpa bentrok jadwal.',
      usageRights: {
        kind: 'Personal',
        terms: 'Untuk avatar pribadi dan profil non-komersial.',
      },
    },
    schedule: {
      earliestFeasibleDeliveryDate: projected,
      preferredDeadline: deliveryDate,
      projectedDeliveryDate: projected,
      proposedDeliveryDate: deliveryDate,
      proposedStartDate: startDate,
      referenceDate: refDate,
      turnaroundWorkingDays: 5,
      capacity: {
        exceedsSoftLimit: false,
        overlappingCommitments: [],
        softLimit: 2,
      },
    },
  }

  const draftTerms: DraftTerms = {
    amount: 350_000,
    currency: 'IDR',
    deliverables: ['Satu berkas PNG 2048 × 2048 piksel', 'Versi latar transparan PNG'],
    deliveryDate,
    extraRevisionPrice: 75_000,
    includedRevisions: 2,
    milestoneLabels: ['Sketsa', 'Pewarnaan', 'Penyerahan'],
    scope: 'Ilustrasi setengah badan satu karakter bergaya editorial dengan latar warna polos.',
    startDate,
    usageRights: 'Personal',
    usageRightsTerms: 'Untuk avatar pribadi dan profil non-komersial.',
    terms:
      'Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien.',
  }

  const sentTerms: SentOfferTerms = {
    amount: 350_000,
    currency: 'IDR',
    deliverables: ['Satu berkas PNG 2048 × 2048 piksel', 'Versi latar transparan PNG'],
    deliveryDate,
    extraRevisionPrice: 75_000,
    includedRevisions: 2,
    milestoneLabels: ['Sketsa', 'Pewarnaan', 'Penyerahan'],
    scope: 'Ilustrasi setengah badan satu karakter bergaya editorial dengan latar warna polos.',
    startDate,
    usageRights: 'Personal',
    usageRightsTerms: 'Untuk avatar pribadi dan profil non-komersial.',
    terms:
      'Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien.',
  }

  const activeProposalExpiresAt = new Date(nowMs + 72 * 60 * 60 * 1000).toISOString()

  return {
    pollingPlan: null,
    analysis: {
      id: runId,
      invalidated: false,
      status: 'Completed',
      toolCalls: buildStandardCompletedToolCalls('31000000-0000-4000-8000-0000000001', 0),
    },
    commission: {
      id: MOCK_PROPOSAL_COMMISSION_ID,
      analysis: { id: runId, invalidated: false, status: 'Completed' },
      draft: { aiSnapshot, revision: 1, terms: draftTerms, validityHours: 72 },
      serviceId: SERVICE_AVATAR_ID,
      serviceTitle: 'Ilustrasi Avatar Karakter',
      status: 'Open',
      brief: {
        budget: { amount: 400_000, currency: 'IDR' },
        clientEmail: 'dina.demo@example.com',
        clientName: 'Dina Maharani',
        preferredDeadline: deliveryDate,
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
            id: fileId,
            contentType: 'image/png',
            fileName: 'referensi-palet-dina.png',
            sizeBytes: 342_500,
          },
        ],
        description:
          'Ilustrasi setengah badan satu karakter bergaya kasual dengan latar warna polos untuk avatar pribadi di media sosial.',
      },
      hold: {
        id: '23000000-0000-4000-8000-000000000001',
        deliveryDate,
        expiresAt: activeProposalExpiresAt,
        proposalVersionId: MOCK_PROPOSAL_VERSION_ID,
        startDate,
        status: 'Active',
      },
      proposalVersions: [
        {
          id: MOCK_PROPOSAL_VERSION_ID,
          expiresAt: activeProposalExpiresAt,
          sentAt: new Date(nowMs - 45 * 60 * 1000).toISOString(),
          status: 'Valid',
          terms: sentTerms,
          version: 2,
        },
        {
          id: '22000000-0000-4000-8000-000000000000',
          expiresAt: new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
          sentAt: new Date(nowMs - 3 * 60 * 60 * 1000).toISOString(),
          status: 'Declined',
          version: 1,
          decline: {
            decision: 'RequestChanges',
            declinedAt: new Date(nowMs - 2 * 60 * 60 * 1000).toISOString(),
            note: 'Mohon tambahkan versi latar transparan PNG agar mudah dipakai di banner profil.',
          },
          terms: {
            ...sentTerms,
            deliverables: ['Satu berkas PNG 2048 × 2048 piksel'],
          },
        },
      ],
    },
    fileUrls: new Map([
      [
        fileId,
        createMockSvgDataUrl('Referensi Palet Dina', 'Lampiran brief privat PNG', '#2563eb'),
      ],
    ]),
  }
}

function buildClarificationRecord(nowMs: number): MockDesignerCommissionRecord {
  const fileId = '26000000-0000-4000-8000-000000000002'
  const runId = '30000000-0000-4000-8000-000000000002'
  const deadline = addDaysIsoDate(nowMs, 7)

  return {
    pollingPlan: null,
    analysis: {
      id: runId,
      invalidated: false,
      status: 'WaitingClarification',
      toolCalls: [
        {
          durationMs: 16,
          inputSummary: { kind: 'BriefRevision' },
          outputSummary: { kind: 'BriefMetadata', recordCount: 1 },
          status: 'Succeeded',
          toolCallId: '31000000-0000-4000-8000-000000000201',
          toolName: 'ReadBrief',
          warningCodes: ['BriefGap'],
        },
        {
          durationMs: 12,
          inputSummary: { kind: 'ScheduleWindow' },
          outputSummary: { kind: 'OverlappingCommitments', recordCount: 2 },
          status: 'Succeeded',
          toolCallId: '31000000-0000-4000-8000-000000000202',
          toolName: 'CheckCapacity',
          warningCodes: ['RushDeadline'],
        },
      ],
    },
    commission: {
      id: MOCK_CLARIFICATION_COMMISSION_ID,
      analysis: { id: runId, invalidated: false, status: 'WaitingClarification' },
      proposalVersions: [],
      serviceId: SERVICE_MASCOT_ID,
      serviceTitle: 'Ilustrasi Maskot Brand',
      status: 'Open',
      brief: {
        answers: [],
        budget: { amount: 1_000_000, currency: 'IDR' },
        clientEmail: 'bagas.demo@example.com',
        clientName: 'Bagas Wijaya',
        preferredDeadline: deadline,
        submittedAt: new Date(nowMs - 2 * 60 * 60 * 1000).toISOString(),
        version: 1,
        attachments: [
          {
            id: fileId,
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
    },
    fileUrls: new Map([
      [fileId, createMockSvgDataUrl('Panduan Kedai Kopi', 'Lampiran brief privat PDF', '#0f766e')],
    ]),
  }
}

function buildOverCapacityRecord(nowMs: number): MockDesignerCommissionRecord {
  const fileId = '26000000-0000-4000-8000-000000000003'
  const runId = '30000000-0000-4000-8000-000000000003'
  const refDate = addDaysIsoDate(nowMs, 0)
  const startDate = addDaysIsoDate(nowMs, 1)
  const deliveryDate = addDaysIsoDate(nowMs, 6)
  const earliest = addDaysIsoDate(nowMs, 13)

  const aiSnapshot: Recommendation = {
    runId,
    unknowns: [],
    quote: {
      baseAmount: 1_200_000,
      currency: 'IDR',
      rushFeeAmount: 250_000,
      totalAmount: 2_100_000,
      usageRightsAmount: 400_000,
      addOns: [
        {
          id: '90000000-0000-4000-8000-000000000002',
          amount: 250_000,
          label: 'Adaptasi cetak ukuran A2 (CMYK)',
        },
      ],
    },
    recommendation: {
      milestoneLabels: ['Arahan visual', 'Tata letak', 'Finalisasi cetak'],
      revisions: { extraRevisionPrice: 75_000, includedRevisions: 2 },
      scope: {
        deliverables: ['Poster digital 1080 × 1350 piksel', 'PDF siap cetak A2 (CMYK, bleed 3 mm)'],
        exclusions: ['Cetak fisik dan distribusi poster'],
        description:
          'Desain poster utama dan key visual pameran komunitas siap tayang digital dan cetak A2.',
      },
      servicePolicyTerms:
        'Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien.',
      summary:
        'Poster utama pameran desain disertai adaptasi cetak A2 dengan tenggat cepat. Jadwal tumpang tindih dengan 3 komitmen aktif.',
      usageRights: {
        kind: 'Commercial',
        terms: 'Lisensi publikasi digital acara dan cetak poster ukuran A2.',
      },
    },
    schedule: {
      earliestFeasibleDeliveryDate: earliest,
      preferredDeadline: deliveryDate,
      projectedDeliveryDate: addDaysIsoDate(nowMs, 9),
      proposedDeliveryDate: deliveryDate,
      proposedStartDate: startDate,
      referenceDate: refDate,
      turnaroundWorkingDays: 7,
      capacity: {
        exceedsSoftLimit: true,
        softLimit: 2,
        overlappingCommitments: [
          {
            endDate: addDaysIsoDate(nowMs, 9),
            kind: 'Project',
            startDate: addDaysIsoDate(nowMs, -2),
          },
          {
            endDate: addDaysIsoDate(nowMs, 12),
            kind: 'Project',
            startDate: addDaysIsoDate(nowMs, 0),
          },
          { endDate: addDaysIsoDate(nowMs, 8), kind: 'Hold', startDate: addDaysIsoDate(nowMs, 2) },
        ],
      },
    },
    warnings: [
      {
        code: 'CapacityExceeded',
        message:
          'Rentang jadwal yang diusulkan tumpang tindih dengan 2 proyek aktif dan 1 slot hold aktif (batas lunak: 2).',
      },
      {
        code: 'RushDeadline',
        message:
          'Tenggat pilihan klien lebih cepat dari estimasi standar 7 hari kerja sehingga biaya percepatan diterapkan.',
      },
    ],
  }

  const draftTerms: DraftTerms = {
    amount: 2_100_000,
    currency: 'IDR',
    deliverables: ['Poster digital 1080 × 1350 piksel', 'PDF siap cetak A2 (CMYK, bleed 3 mm)'],
    deliveryDate,
    extraRevisionPrice: 75_000,
    includedRevisions: 2,
    milestoneLabels: ['Arahan visual', 'Tata letak', 'Finalisasi cetak'],
    scope: 'Desain poster utama dan key visual pameran komunitas siap tayang digital dan cetak A2.',
    startDate,
    usageRights: 'Commercial',
    usageRightsTerms: 'Lisensi publikasi digital acara dan cetak poster ukuran A2.',
    terms:
      'Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien.',
  }

  return {
    pollingPlan: null,
    analysis: {
      id: runId,
      invalidated: false,
      status: 'Completed',
      toolCalls: buildStandardCompletedToolCalls('31000000-0000-4000-8000-0000000003', 3, [
        'CapacityExceeded',
        'RushDeadline',
      ]),
    },
    commission: {
      id: MOCK_OVER_CAPACITY_COMMISSION_ID,
      analysis: { id: runId, invalidated: false, status: 'Completed' },
      draft: { aiSnapshot, revision: 1, terms: draftTerms, validityHours: 72 },
      proposalVersions: [],
      serviceId: SERVICE_POSTER_ID,
      serviceTitle: 'Desain Poster & Key Visual Acara',
      status: 'Open',
      brief: {
        budget: { amount: 2_200_000, currency: 'IDR' },
        clientEmail: 'sinta.demo@example.com',
        clientName: 'Sinta Lestari',
        preferredDeadline: deliveryDate,
        submittedAt: new Date(nowMs - 70 * 60 * 1000).toISOString(),
        version: 1,
        answers: [
          {
            type: 'single_choice',
            prompt: 'Format utama poster yang dibutuhkan?',
            questionKey: 'format-tayang',
            value: 'Digital dan cetak',
          },
        ],
        attachments: [
          {
            id: fileId,
            contentType: 'image/webp',
            fileName: 'moodboard-pameran-sinta.webp',
            sizeBytes: 518_000,
          },
        ],
        description:
          'Kami membutuhkan poster utama dan adaptasi cetak ukuran A2 (CMYK) untuk pameran desain komunitas akhir minggu depan.',
      },
    },
    fileUrls: new Map([
      [
        fileId,
        createMockSvgDataUrl('Brief Pameran Sinta', 'Lampiran referensi cetak A2', '#1d4ed8'),
      ],
    ]),
  }
}

function buildPollingRecommendation(
  runId: string,
  nowMs: number,
  currency: string,
): Recommendation {
  const refDate = addDaysIsoDate(nowMs, 0)
  const startDate = addDaysIsoDate(nowMs, 14)
  const deliveryDate = addDaysIsoDate(nowMs, 21)
  return {
    runId,
    unknowns: [],
    warnings: [],
    quote: {
      baseAmount: 350_000,
      currency,
      rushFeeAmount: 0,
      totalAmount: 470_000,
      usageRightsAmount: 0,
      addOns: [
        {
          id: '90000000-0000-4000-8000-000000000000',
          amount: 120_000,
          label: 'Latar ilustrasi detail',
        },
      ],
    },
    recommendation: {
      milestoneLabels: ['Sketsa', 'Pewarnaan', 'Penyerahan'],
      revisions: { extraRevisionPrice: 75_000, includedRevisions: 2 },
      scope: {
        deliverables: ['Satu berkas PNG 2048 × 2048 piksel dengan latar detail'],
        exclusions: ['Berkas sumber berlapis dan hak cetak merchandise'],
        description:
          'Ilustrasi avatar setengah badan satu karakter dengan latar kafe bernuansa senja.',
      },
      servicePolicyTerms:
        'Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien.',
      summary:
        'Ilustrasi avatar karakter setengah badan dengan latar kafe hangat untuk profil pribadi.',
      usageRights: {
        kind: 'Personal',
        terms: 'Penggunaan pribadi pada profil kreator dan media sosial non-komersial.',
      },
    },
    schedule: {
      earliestFeasibleDeliveryDate: deliveryDate,
      preferredDeadline: deliveryDate,
      projectedDeliveryDate: addDaysIsoDate(nowMs, 7),
      proposedDeliveryDate: deliveryDate,
      proposedStartDate: startDate,
      referenceDate: refDate,
      turnaroundWorkingDays: 5,
      capacity: {
        exceedsSoftLimit: false,
        overlappingCommitments: [],
        softLimit: 2,
      },
    },
  }
}

function recommendationToDraftTerms(recommendation: Recommendation): DraftTerms {
  const { quote, recommendation: rec, schedule } = recommendation
  return {
    currency: quote.currency,
    deliverables: [...rec.scope.deliverables],
    deliveryDate: schedule.proposedDeliveryDate,
    includedRevisions: rec.revisions.includedRevisions,
    milestoneLabels: [...rec.milestoneLabels],
    scope: rec.scope.description,
    startDate: schedule.proposedStartDate,
    ...(quote.totalAmount !== null ? { amount: quote.totalAmount } : {}),
    ...(rec.revisions.extraRevisionPrice !== undefined
      ? { extraRevisionPrice: rec.revisions.extraRevisionPrice }
      : {}),
    ...(rec.servicePolicyTerms ? { terms: rec.servicePolicyTerms } : {}),
    ...(rec.usageRights.kind !== 'Unknown' ? { usageRights: rec.usageRights.kind } : {}),
    ...(rec.usageRights.terms ? { usageRightsTerms: rec.usageRights.terms } : {}),
  }
}

function buildLivePollingRecord(nowMs: number): MockDesignerCommissionRecord {
  const runId = '30000000-0000-4000-8000-000000000004'
  const deliveryDate = addDaysIsoDate(nowMs, 21)
  const nextRecommendation = buildPollingRecommendation(runId, nowMs, 'IDR')

  return {
    fileUrls: new Map(),
    analysis: {
      id: runId,
      invalidated: false,
      status: 'Queued',
      toolCalls: [],
    },
    commission: {
      id: MOCK_LIVE_POLLING_COMMISSION_ID,
      analysis: { id: runId, invalidated: false, status: 'Queued' },
      proposalVersions: [],
      serviceId: SERVICE_AVATAR_ID,
      serviceTitle: 'Ilustrasi Avatar Karakter',
      status: 'Open',
      brief: {
        attachments: [],
        budget: { amount: 500_000, currency: 'IDR' },
        clientEmail: 'tegar.demo@example.com',
        clientName: 'Tegar Mahendra',
        preferredDeadline: deliveryDate,
        submittedAt: new Date(nowMs - 5 * 60 * 1000).toISOString(),
        version: 1,
        answers: [
          {
            type: 'single_choice',
            prompt: 'Apakah ilustrasi ini untuk penggunaan pribadi atau komersial?',
            questionKey: 'tujuan-penggunaan',
            value: 'Pribadi',
          },
        ],
        description:
          'Saya ingin ilustrasi avatar setengah badan bergaya editorial dengan tambahan latar kafe hangat bernuansa senja untuk profil pribadi.',
      },
    },
    pollingPlan: {
      mode: 'complete',
      nextDraftTerms: recommendationToDraftTerms(nextRecommendation),
      nextRecommendation,
      pollCount: 0,
    },
  }
}

function buildFailedAnalysisRecord(nowMs: number): MockDesignerCommissionRecord {
  const runId = '30000000-0000-4000-8000-000000000005'
  const deadline = addDaysIsoDate(nowMs, 16)

  return {
    fileUrls: new Map(),
    analysis: {
      id: runId,
      invalidated: false,
      status: 'Running',
      toolCalls: [
        {
          durationMs: 15,
          inputSummary: { kind: 'BriefRevision' },
          outputSummary: { kind: 'BriefMetadata', recordCount: 1 },
          status: 'Succeeded',
          toolCallId: '31000000-0000-4000-8000-000000000501',
          toolName: 'ReadBrief',
          warningCodes: [],
        },
      ],
    },
    commission: {
      id: MOCK_FAILED_ANALYSIS_COMMISSION_ID,
      analysis: { id: runId, invalidated: false, status: 'Running' },
      proposalVersions: [],
      serviceId: SERVICE_MASCOT_ID,
      serviceTitle: 'Ilustrasi Maskot Brand',
      status: 'Open',
      brief: {
        answers: [],
        attachments: [],
        budget: { amount: 950_000, currency: 'IDR' },
        clientEmail: 'laras.demo@example.com',
        clientName: 'Laras Putri',
        preferredDeadline: deadline,
        submittedAt: new Date(nowMs - 25 * 60 * 1000).toISOString(),
        version: 1,
        description:
          'Perancangan maskot burung hantu untuk aplikasi belajar anak, kebutuhan penggunaan komersial di aplikasi dan media sosial.',
      },
    },
    pollingPlan: {
      mode: 'fail',
      pollCount: 0,
    },
  }
}

function buildAgreedRecord(nowMs: number): MockDesignerCommissionRecord {
  const runId = '30000000-0000-4000-8000-000000000011'
  const startDate = addDaysIsoDate(nowMs, -2)
  const deliveryDate = addDaysIsoDate(nowMs, 9)
  const sentTerms: SentOfferTerms = {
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
  const sentAt = new Date(nowMs - 48 * 60 * 60 * 1000).toISOString()
  const expiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString()
  const acceptedAt = new Date(nowMs - 36 * 60 * 60 * 1000).toISOString()
  const proposalVersionId = '22000000-0000-4000-8000-000000000011'

  return {
    fileUrls: new Map(),
    pollingPlan: null,
    analysis: {
      id: runId,
      invalidated: false,
      status: 'Completed',
      toolCalls: buildStandardCompletedToolCalls('31000000-0000-4000-8000-0000000011', 1),
    },
    commission: {
      id: MOCK_AGREED_COMMISSION_ID,
      analysis: { id: runId, invalidated: false, status: 'Completed' },
      projectId: '25000000-0000-4000-8000-000000000011',
      serviceId: SERVICE_POSTER_ID,
      serviceTitle: 'Desain Poster & Key Visual Acara',
      status: 'Agreed',
      agreement: {
        id: '24000000-0000-4000-8000-000000000011',
        acceptedAt,
        commissionId: MOCK_AGREED_COMMISSION_ID,
        proposalVersionId,
        terms: sentTerms,
      },
      brief: {
        attachments: [],
        clientEmail: 'raka.demo@example.com',
        clientName: 'Raka Pratama',
        description: 'Key visual festival musik kampus untuk publikasi Instagram dan cetak A3.',
        preferredDeadline: deliveryDate,
        submittedAt: sentAt,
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
      hold: {
        id: '23000000-0000-4000-8000-000000000011',
        deliveryDate,
        expiresAt,
        proposalVersionId,
        startDate,
        status: 'Locked',
      },
      proposalVersions: [
        {
          id: proposalVersionId,
          expiresAt,
          sentAt,
          status: 'Accepted',
          terms: sentTerms,
          version: 1,
        },
      ],
    },
  }
}

function buildClosedRecord(nowMs: number): MockDesignerCommissionRecord {
  const runId = '30000000-0000-4000-8000-000000000006'
  const startDate = addDaysIsoDate(nowMs, -10)
  const deliveryDate = addDaysIsoDate(nowMs, -3)
  const sentTerms: SentOfferTerms = {
    amount: 350_000,
    currency: 'IDR',
    deliverables: ['Satu berkas PNG 2048 × 2048 piksel'],
    deliveryDate,
    includedRevisions: 2,
    milestoneLabels: ['Sketsa', 'Pewarnaan', 'Penyerahan'],
    scope: 'Ilustrasi avatar karakter kasual.',
    startDate,
    terms: 'Sesuai ketentuan standar layanan demo.',
    usageRights: 'Personal',
  }
  const proposalVersionId = '22000000-0000-4000-8000-000000000006'

  return {
    fileUrls: new Map(),
    pollingPlan: null,
    analysis: {
      id: runId,
      invalidated: true,
      status: 'Completed',
      toolCalls: buildStandardCompletedToolCalls('31000000-0000-4000-8000-0000000006', 0),
    },
    commission: {
      id: MOCK_CLOSED_COMMISSION_ID,
      analysis: { id: runId, invalidated: true, status: 'Completed' },
      serviceId: SERVICE_AVATAR_ID,
      serviceTitle: 'Ilustrasi Avatar Karakter',
      status: 'Closed',
      brief: {
        answers: [],
        attachments: [],
        clientEmail: 'dimas.demo@example.com',
        clientName: 'Dimas Prakoso',
        description: 'Avatar ilustrasi untuk profil komunitas gim daring.',
        submittedAt: new Date(nowMs - 72 * 60 * 60 * 1000).toISOString(),
        version: 1,
      },
      hold: {
        id: '23000000-0000-4000-8000-000000000006',
        deliveryDate,
        expiresAt: new Date(nowMs - 24 * 60 * 60 * 1000).toISOString(),
        proposalVersionId,
        startDate,
        status: 'Released',
      },
      proposalVersions: [
        {
          id: proposalVersionId,
          expiresAt: new Date(nowMs - 24 * 60 * 60 * 1000).toISOString(),
          sentAt: new Date(nowMs - 68 * 60 * 60 * 1000).toISOString(),
          status: 'Declined',
          terms: sentTerms,
          version: 1,
          decline: {
            decision: 'Decline',
            declinedAt: new Date(nowMs - 60 * 60 * 60 * 1000).toISOString(),
            note: 'Maaf, rencana pembaruan profil kami ditunda ke kuartal berikutnya.',
          },
        },
      ],
    },
  }
}

export function createInitialMockInboxRecords(
  nowMs: number,
): Map<string, MockDesignerCommissionRecord> {
  const records = [
    buildLivePollingRecord(nowMs),
    buildOverCapacityRecord(nowMs),
    buildClarificationRecord(nowMs),
    buildDinaRecord(nowMs),
    buildFailedAnalysisRecord(nowMs),
    buildAgreedRecord(nowMs),
    buildClosedRecord(nowMs),
  ]
  return new Map(records.map(record => [record.commission.id, record]))
}

export function createNewMockInboxRecord(
  commissionId: string,
  serviceId: string,
  serviceTitle: string,
  brief: DesignerCommission['brief'],
  fileUrls: Map<string, string>,
  runId: string,
  nowMs: number,
  currency: string,
): MockDesignerCommissionRecord {
  const nextRecommendation = buildPollingRecommendation(runId, nowMs, currency)
  return {
    fileUrls,
    analysis: {
      id: runId,
      invalidated: false,
      status: 'Queued',
      toolCalls: [],
    },
    commission: {
      id: commissionId,
      analysis: { id: runId, invalidated: false, status: 'Queued' },
      brief,
      proposalVersions: [],
      serviceId,
      serviceTitle,
      status: 'Open',
    },
    pollingPlan: {
      mode: 'complete',
      nextDraftTerms: recommendationToDraftTerms(nextRecommendation),
      nextRecommendation,
      pollCount: 0,
    },
  }
}

export function expireDesignerProposalsIfNeeded(
  record: MockDesignerCommissionRecord,
  nowMs: number,
): void {
  if (record.commission.status !== 'Open') {
    return
  }

  let changed = false
  let expiredProposalId: string | null = null
  const updatedVersions = record.commission.proposalVersions.map(version => {
    if (version.status === 'Valid' && Date.parse(version.expiresAt) <= nowMs) {
      changed = true
      expiredProposalId = version.id
      return { ...version, status: 'Expired' as const }
    }
    return version
  })

  if (!changed) {
    return
  }

  let updatedHold = record.commission.hold
  if (
    updatedHold &&
    updatedHold.status === 'Active' &&
    updatedHold.proposalVersionId === expiredProposalId
  ) {
    updatedHold = { ...updatedHold, status: 'Released' }
  }

  record.commission = {
    ...record.commission,
    hold: updatedHold,
    proposalVersions: updatedVersions,
  }
}

export function buildInboxList(
  records: ReadonlyMap<string, MockDesignerCommissionRecord>,
  nowMs: number,
): Inbox {
  const items: InboxItem[] = []
  for (const record of records.values()) {
    expireDesignerProposalsIfNeeded(record, nowMs)
    const { commission } = record
    const latestDeclinedVersion = commission.proposalVersions.find(
      version => version.decline !== undefined,
    )
    const latestProposalDecline: ProposalDeclineSummary | undefined = latestDeclinedVersion?.decline
      ? {
          decline: structuredClone(latestDeclinedVersion.decline),
          proposalVersionId: latestDeclinedVersion.id,
        }
      : undefined

    items.push({
      id: commission.id,
      analysis: structuredClone(commission.analysis),
      clientName: commission.brief.clientName,
      serviceId: commission.serviceId,
      serviceTitle: commission.serviceTitle,
      status: commission.status,
      submittedAt: commission.brief.submittedAt,
      ...(latestProposalDecline ? { latestProposalDecline } : {}),
    })
  }

  items.sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt))
  return { items }
}

function advanceFailurePolling(record: MockDesignerCommissionRecord): void {
  const failedTools: ToolCall[] = [
    ...record.analysis.toolCalls,
    {
      durationMs: 1420,
      inputSummary: { kind: 'ServiceRules' },
      outputSummary: { kind: 'NoResult' },
      status: 'Failed',
      toolCallId: `31000000-0000-4000-8000-${String(Date.now()).slice(-12).padStart(12, '0')}`,
      toolName: 'ReadStructuredPricing',
      warningCodes: [],
    },
  ]

  record.analysis = {
    ...record.analysis,
    status: 'Failed',
    toolCalls: failedTools,
    failure: {
      code: 'model_provider_timeout',
      message:
        'Analisis Commission Agent gagal diselesaikan setelah percobaan ulang otomatis. Anda tetap dapat meninjau brief, menyusun Draf manual, atau menjalankan analisis ulang.',
    },
  }
  record.commission = {
    ...record.commission,
    analysis: {
      id: record.analysis.id,
      invalidated: record.analysis.invalidated,
      status: 'Failed',
    },
  }
  record.pollingPlan = null
}

function advanceCompletionPolling(
  record: MockDesignerCommissionRecord,
  plan: MockPollingPlan,
): void {
  const allTools = buildStandardCompletedToolCalls('31000000-0000-4000-8000-0000000009', 0)
  if (plan.pollCount === 1) {
    return
  }
  if (plan.pollCount === 2) {
    record.analysis = {
      ...record.analysis,
      status: 'Running',
      toolCalls: allTools.slice(0, 2),
    }
    record.commission = {
      ...record.commission,
      analysis: { ...record.commission.analysis, status: 'Running' },
    }
    return
  }
  if (plan.pollCount === 3) {
    record.analysis = {
      ...record.analysis,
      status: 'Running',
      toolCalls: allTools.slice(0, 5),
    }
    record.commission = {
      ...record.commission,
      analysis: { ...record.commission.analysis, status: 'Running' },
    }
    return
  }

  const nextRec = plan.nextRecommendation
  const hasExistingDraft = record.commission.draft !== undefined
  record.analysis = {
    ...record.analysis,
    status: 'Completed',
    toolCalls: allTools,
    ...(hasExistingDraft && nextRec ? { candidate: structuredClone(nextRec) } : {}),
  }

  const createdDraft: Draft | undefined =
    !hasExistingDraft && nextRec && plan.nextDraftTerms
      ? {
          aiSnapshot: structuredClone(nextRec),
          revision: 1,
          terms: structuredClone(plan.nextDraftTerms),
          validityHours: 72,
        }
      : record.commission.draft

  record.commission = {
    ...record.commission,
    analysis: {
      id: record.analysis.id,
      invalidated: record.analysis.invalidated,
      status: 'Completed',
    },
    ...(createdDraft ? { draft: createdDraft } : {}),
  }
  record.pollingPlan = null
}

export function pollMockAnalysis(record: MockDesignerCommissionRecord): AgentRun {
  if (
    record.pollingPlan &&
    !record.analysis.invalidated &&
    (record.analysis.status === 'Queued' || record.analysis.status === 'Running')
  ) {
    record.pollingPlan.pollCount += 1
    if (record.pollingPlan.mode === 'fail') {
      advanceFailurePolling(record)
    } else {
      advanceCompletionPolling(record, record.pollingPlan)
    }
  }
  return structuredClone(record.analysis)
}

export function startMockRerunAnalysis(
  record: MockDesignerCommissionRecord,
  newRunId: string,
  nowMs: number,
  workspaceCurrency: string,
): AgentRun {
  if (record.commission.status !== 'Open') {
    throw new ApiError({
      code: 'commission_not_open',
      detail: 'Analisis ulang hanya tersedia untuk komisi yang masih Terbuka.',
      status: 409,
      title: 'Conflict',
    })
  }
  if (
    !record.analysis.invalidated &&
    (record.analysis.status === 'Queued' ||
      record.analysis.status === 'Running' ||
      record.analysis.status === 'WaitingClarification')
  ) {
    throw new ApiError({
      code: 'analysis_already_active',
      detail: 'Analisis sebelumnya masih aktif atau menunggu jawaban klarifikasi.',
      status: 409,
      title: 'Conflict',
    })
  }

  const nextRecommendation = buildPollingRecommendation(newRunId, nowMs, workspaceCurrency)
  const nextRun: AgentRun = {
    id: newRunId,
    invalidated: false,
    status: 'Queued',
    toolCalls: [],
  }

  record.analysis = nextRun
  record.pollingPlan = {
    mode: 'complete',
    nextDraftTerms: recommendationToDraftTerms(nextRecommendation),
    nextRecommendation,
    pollCount: 0,
  }
  record.commission = {
    ...record.commission,
    analysis: { id: newRunId, invalidated: false, status: 'Queued' },
  }
  return structuredClone(nextRun)
}

function validateDraftTermsPayload(
  terms: DraftTerms,
  fieldErrors: { message: string; pointer: string }[],
): void {
  if (terms.amount !== undefined && (!Number.isInteger(terms.amount) || terms.amount < 0)) {
    fieldErrors.push({
      message: 'Harga penawaran harus bilangan bulat 0 atau lebih.',
      pointer: '/terms/amount',
    })
  }
  if (
    terms.includedRevisions !== undefined &&
    (!Number.isInteger(terms.includedRevisions) || terms.includedRevisions < 0)
  ) {
    fieldErrors.push({
      message: 'Jumlah revisi termasuk harus bilangan bulat 0 atau lebih.',
      pointer: '/terms/includedRevisions',
    })
  }
  if (
    terms.extraRevisionPrice !== undefined &&
    (!Number.isInteger(terms.extraRevisionPrice) || terms.extraRevisionPrice < 0)
  ) {
    fieldErrors.push({
      message: 'Biaya revisi tambahan harus bilangan bulat 0 atau lebih.',
      pointer: '/terms/extraRevisionPrice',
    })
  }
  if (terms.scope !== undefined && terms.scope.trim().length === 0) {
    fieldErrors.push({ message: 'Ruang lingkup tidak boleh kosong.', pointer: '/terms/scope' })
  }
  if (terms.startDate !== undefined && !DATE_ONLY_PATTERN.test(terms.startDate)) {
    fieldErrors.push({
      message: 'Format tanggal mulai harus YYYY-MM-DD.',
      pointer: '/terms/startDate',
    })
  }
  if (terms.deliveryDate !== undefined && !DATE_ONLY_PATTERN.test(terms.deliveryDate)) {
    fieldErrors.push({
      message: 'Format tanggal pengiriman harus YYYY-MM-DD.',
      pointer: '/terms/deliveryDate',
    })
  }
  if (
    terms.startDate &&
    terms.deliveryDate &&
    DATE_ONLY_PATTERN.test(terms.startDate) &&
    DATE_ONLY_PATTERN.test(terms.deliveryDate) &&
    terms.deliveryDate < terms.startDate
  ) {
    fieldErrors.push({
      message: 'Tanggal pengiriman harus sama dengan atau setelah tanggal mulai.',
      pointer: '/terms/deliveryDate',
    })
  }
  terms.deliverables?.forEach((item, index) => {
    if (item.trim().length === 0) {
      fieldErrors.push({
        message: 'Item hasil akhir tidak boleh kosong.',
        pointer: `/terms/deliverables/${index}`,
      })
    }
  })
  terms.milestoneLabels?.forEach((item, index) => {
    if (item.trim().length === 0) {
      fieldErrors.push({
        message: 'Label milestone tidak boleh kosong.',
        pointer: `/terms/milestoneLabels/${index}`,
      })
    }
  })
}

export function saveMockDraft(
  record: MockDesignerCommissionRecord,
  payload: DraftWrite,
  workspace: Workspace,
): Draft {
  if (record.commission.status !== 'Open') {
    throw new ApiError({
      code: 'commission_not_open',
      detail: 'Draf hanya dapat disimpan pada komisi yang masih Terbuka.',
      status: 409,
      title: 'Conflict',
    })
  }

  const currentRevision = record.commission.draft?.revision ?? 0
  if (payload.draftRevision !== currentRevision) {
    throw new ApiError({
      code: 'stale_draft',
      detail: 'Revisi Draf sudah berubah. Muat ulang komisi sebelum menyimpan lagi.',
      status: 409,
      title: 'Conflict',
    })
  }

  if (payload.terms.currency !== workspace.currency) {
    throw new ApiError({
      code: 'draft_currency_mismatch',
      detail: `Mata uang Draf harus sesuai mata uang ruang kerja aktif (${workspace.currency}).`,
      status: 409,
      title: 'Conflict',
    })
  }

  const fieldErrors: { message: string; pointer: string }[] = []
  validateDraftTermsPayload(payload.terms, fieldErrors)
  if (
    payload.validityHours !== undefined &&
    (!Number.isInteger(payload.validityHours) || payload.validityHours < 1)
  ) {
    fieldErrors.push({
      message: 'Masa berlaku Proposal harus bilangan bulat minimal 1 jam.',
      pointer: '/validityHours',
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

  const nextDraft: Draft = {
    revision: currentRevision + 1,
    terms: structuredClone(payload.terms),
    validityHours: payload.validityHours ?? record.commission.draft?.validityHours ?? 72,
    ...(record.commission.draft?.aiSnapshot
      ? { aiSnapshot: structuredClone(record.commission.draft.aiSnapshot) }
      : {}),
  }

  record.commission = {
    ...record.commission,
    draft: nextDraft,
  }
  return structuredClone(nextDraft)
}

export function applyMockRecommendation(
  record: MockDesignerCommissionRecord,
  payload: ApplyRecommendation,
  workspace: Workspace,
): Draft {
  if (record.commission.status !== 'Open') {
    throw new ApiError({
      code: 'commission_not_open',
      detail: 'Rekomendasi hanya dapat diterapkan pada komisi Terbuka.',
      status: 409,
      title: 'Conflict',
    })
  }

  const existingDraft = record.commission.draft
  if (!existingDraft || existingDraft.revision !== payload.draftRevision) {
    throw new ApiError({
      code: 'stale_draft',
      detail: 'Revisi Draf sudah berubah. Muat ulang sebelum menerapkan rekomendasi.',
      status: 409,
      title: 'Conflict',
    })
  }

  const candidate = record.analysis.candidate
  if (
    !candidate ||
    record.analysis.invalidated ||
    record.analysis.status !== 'Completed' ||
    record.analysis.id !== payload.runId
  ) {
    throw new ApiError({
      code: 'recommendation_not_applicable',
      detail: 'Kandidat rekomendasi tidak lagi berlaku untuk diterapkan.',
      status: 409,
      title: 'Conflict',
    })
  }

  if (existingDraft.terms.currency !== workspace.currency) {
    throw new ApiError({
      code: 'draft_currency_mismatch',
      detail: 'Mata uang Draf berbeda dengan mata uang ruang kerja aktif.',
      status: 409,
      title: 'Conflict',
    })
  }
  if (candidate.quote.currency !== workspace.currency) {
    throw new ApiError({
      code: 'recommendation_currency_mismatch',
      detail: 'Mata uang kandidat rekomendasi berbeda dengan mata uang ruang kerja aktif.',
      status: 409,
      title: 'Conflict',
    })
  }

  const mapped = recommendationToDraftTerms(candidate)
  const mergedTerms: DraftTerms = {
    ...existingDraft.terms,
    ...mapped,
    ...(candidate.quote.totalAmount === null && existingDraft.terms.amount !== undefined
      ? { amount: existingDraft.terms.amount }
      : {}),
  }

  const nextDraft: Draft = {
    revision: existingDraft.revision + 1,
    terms: mergedTerms,
    validityHours: existingDraft.validityHours,
    ...(existingDraft.aiSnapshot ? { aiSnapshot: structuredClone(existingDraft.aiSnapshot) } : {}),
  }

  const { candidate: _applied, ...restAnalysis } = record.analysis
  record.analysis = restAnalysis
  record.commission = {
    ...record.commission,
    draft: nextDraft,
  }
  return structuredClone(nextDraft)
}

export function bypassMockClarification(record: MockDesignerCommissionRecord): Clarification {
  if (
    record.commission.status !== 'Open' ||
    !record.commission.clarification ||
    record.commission.clarification.status !== 'Pending'
  ) {
    throw new ApiError({
      code: 'clarification_not_pending',
      detail: 'Tidak ada klarifikasi tertunda yang dapat dilewati.',
      status: 409,
      title: 'Conflict',
    })
  }

  const bypassed: Clarification = {
    ...record.commission.clarification,
    status: 'Bypassed',
  }

  record.analysis = {
    ...record.analysis,
    invalidated: true,
  }
  record.pollingPlan = null
  record.commission = {
    ...record.commission,
    analysis: { ...record.commission.analysis, invalidated: true },
    clarification: bypassed,
  }
  return structuredClone(bypassed)
}

export function closeMockCommission(record: MockDesignerCommissionRecord): void {
  if (record.commission.status !== 'Open') {
    throw new ApiError({
      code: 'commission_not_open',
      detail: 'Hanya komisi berstatus Terbuka yang dapat ditutup.',
      status: 409,
      title: 'Conflict',
    })
  }

  const nextProposals = record.commission.proposalVersions.map(version =>
    version.status === 'Valid' ? { ...version, status: 'Superseded' as const } : version,
  )
  const nextHold: Hold | undefined =
    record.commission.hold?.status === 'Active'
      ? { ...record.commission.hold, status: 'Released' }
      : record.commission.hold

  record.analysis = { ...record.analysis, invalidated: true }
  record.pollingPlan = null
  record.commission = {
    ...record.commission,
    analysis: { ...record.commission.analysis, invalidated: true },
    hold: nextHold,
    proposalVersions: nextProposals,
    status: 'Closed',
  }
}

function collectMissingSentTermErrors(terms: DraftTerms): { message: string; pointer: string }[] {
  const fieldErrors: { message: string; pointer: string }[] = []
  const checks: readonly (readonly [boolean, string, string])[] = [
    [terms.amount === undefined, 'Harga wajib diisi sebelum mengirim Proposal.', '/terms/amount'],
    [!terms.scope?.trim(), 'Ruang lingkup wajib diisi sebelum mengirim Proposal.', '/terms/scope'],
    [
      !terms.usageRights,
      'Hak penggunaan (Pribadi atau Komersial) wajib dipilih.',
      '/terms/usageRights',
    ],
    [
      terms.includedRevisions === undefined,
      'Jumlah revisi termasuk wajib diisi.',
      '/terms/includedRevisions',
    ],
    [
      !terms.deliverables || terms.deliverables.length === 0,
      'Tambahkan minimal satu hasil akhir (deliverables).',
      '/terms/deliverables',
    ],
    [
      !terms.milestoneLabels || terms.milestoneLabels.length === 0,
      'Tambahkan minimal satu tahapan proyek (milestones).',
      '/terms/milestoneLabels',
    ],
    [terms.terms === undefined, 'Ketentuan tambahan wajib diisi (boleh ringkas).', '/terms/terms'],
  ]

  for (const [invalid, message, pointer] of checks) {
    if (invalid) {
      fieldErrors.push({ message, pointer })
    }
  }

  if (Boolean(terms.startDate) !== Boolean(terms.deliveryDate)) {
    fieldErrors.push({
      message: 'Proposal bertanggal wajib menyertakan tanggal mulai sekaligus tanggal pengiriman.',
      pointer: terms.startDate ? '/terms/deliveryDate' : '/terms/startDate',
    })
  }
  return fieldErrors
}

function assertCompleteSentTerms(terms: DraftTerms): SentOfferTerms {
  const fieldErrors = collectMissingSentTermErrors(terms)
  if (fieldErrors.length > 0) {
    throw new ApiError({
      code: 'validation_failed',
      detail: fieldErrors[0]?.message,
      errors: fieldErrors,
      status: 422,
      title: 'Unprocessable Entity',
    })
  }

  return {
    amount: terms.amount!,
    currency: terms.currency,
    deliverables: [...terms.deliverables!],
    includedRevisions: terms.includedRevisions!,
    milestoneLabels: [...terms.milestoneLabels!],
    scope: terms.scope!,
    terms: terms.terms!,
    usageRights: terms.usageRights!,
    ...(terms.deliveryDate ? { deliveryDate: terms.deliveryDate } : {}),
    ...(terms.extraRevisionPrice !== undefined
      ? { extraRevisionPrice: terms.extraRevisionPrice }
      : {}),
    ...(terms.startDate ? { startDate: terms.startDate } : {}),
    ...(terms.usageRightsTerms ? { usageRightsTerms: terms.usageRightsTerms } : {}),
  }
}

export function sendMockProposalVersion(
  record: MockDesignerCommissionRecord,
  payload: SendProposalVersion,
  workspace: Workspace,
  nowMs: number,
  generateId: () => string,
  allRecords: ReadonlyMap<string, MockDesignerCommissionRecord>,
  activeProjectWindows?: ReadonlyMap<string, ActiveProjectDateWindow>,
): ProposalVersion {
  if (record.commission.status !== 'Open') {
    throw new ApiError({
      code: 'commission_not_open',
      detail: 'Proposal hanya dapat dikirim pada komisi yang masih Terbuka.',
      status: 409,
      title: 'Conflict',
    })
  }

  const draft = record.commission.draft
  if (!draft || draft.revision !== payload.draftRevision) {
    throw new ApiError({
      code: 'stale_draft',
      detail: 'Revisi Draf sudah berubah. Muat ulang dan tinjau Draf sebelum mengirim.',
      status: 409,
      title: 'Conflict',
    })
  }

  if (draft.terms.currency !== workspace.currency) {
    throw new ApiError({
      code: 'draft_currency_mismatch',
      detail: 'Mata uang Draf berbeda dengan mata uang ruang kerja aktif.',
      status: 409,
      title: 'Conflict',
    })
  }

  const completeTerms = assertCompleteSentTerms(draft.terms)

  if (
    completeTerms.startDate &&
    completeTerms.deliveryDate &&
    workspace.capacitySoftLimit !== null
  ) {
    const { overlappingHolds, overlappingProjects } = calculateOverlappingCapacity(
      record.commission.id,
      completeTerms.startDate,
      completeTerms.deliveryDate,
      allRecords,
      nowMs,
      activeProjectWindows,
    )
    const combined = overlappingProjects + overlappingHolds
    if (combined > workspace.capacitySoftLimit && payload.confirmOverCapacity !== true) {
      throw new ApiError({
        code: 'capacity_confirmation_required',
        detail: 'Beban proyek dan hold aktif melebihi batas kapasitas lunak ruang kerja.',
        status: 409,
        title: 'Conflict',
        capacity: {
          overlappingHolds,
          overlappingProjects,
          softLimit: workspace.capacitySoftLimit,
        },
      })
    }
  }

  const nextVersionNumber = (record.commission.proposalVersions[0]?.version ?? 0) + 1
  const sentAt = new Date(nowMs).toISOString()
  const expiresAt = new Date(nowMs + draft.validityHours * 60 * 60 * 1000).toISOString()
  const proposalId = generateId()

  const newProposal: ProposalVersion = {
    id: proposalId,
    expiresAt,
    sentAt,
    status: 'Valid',
    terms: completeTerms,
    version: nextVersionNumber,
  }

  const supersededVersions = record.commission.proposalVersions.map(version =>
    version.status === 'Valid' ? { ...version, status: 'Superseded' as const } : version,
  )

  let nextHold: Hold | undefined = record.commission.hold
  if (completeTerms.startDate && completeTerms.deliveryDate) {
    nextHold = {
      id: record.commission.hold?.id ?? generateId(),
      deliveryDate: completeTerms.deliveryDate,
      expiresAt,
      proposalVersionId: proposalId,
      startDate: completeTerms.startDate,
      status: 'Active',
    }
  } else if (nextHold && nextHold.status === 'Active') {
    nextHold = { ...nextHold, status: 'Released' }
  }

  record.commission = {
    ...record.commission,
    hold: nextHold,
    proposalVersions: [newProposal, ...supersededVersions],
  }

  return structuredClone(newProposal)
}

/**
 * Synchronize Designer-side mutations (Proposal send, Commission close, Clarification bypass) into
 * the Guest Commission view so both portals observe one authoritative Commission state in mock
 * mode.
 */
export function syncDesignerRecordToGuest(
  designerCommission: DesignerCommission,
  existingGuest: GuestCommission | undefined,
): GuestCommission {
  const activeValid =
    designerCommission.status === 'Open'
      ? designerCommission.proposalVersions.find(
          (version): version is ActiveProposalVersion => version.status === 'Valid',
        )
      : undefined

  return {
    id: designerCommission.id,
    brief: structuredClone(designerCommission.brief),
    serviceTitle: designerCommission.serviceTitle,
    status: designerCommission.status,
    ...(designerCommission.clarification
      ? { clarification: structuredClone(designerCommission.clarification) }
      : {}),
    ...(activeValid ? { activeProposalVersion: structuredClone(activeValid) } : {}),
    ...(designerCommission.agreement
      ? { agreement: structuredClone(designerCommission.agreement) }
      : existingGuest?.agreement &&
          designerCommission.status !== 'Open' &&
          designerCommission.status !== 'Closed'
        ? { agreement: structuredClone(existingGuest.agreement) }
        : {}),
    ...(existingGuest?.project &&
    designerCommission.status !== 'Open' &&
    designerCommission.status !== 'Closed'
      ? { project: structuredClone(existingGuest.project) }
      : {}),
  }
}

/**
 * Synchronize a Guest Client Clarification reply into the Designer Inbox record and queue analysis
 * resumption.
 */
export function syncGuestClarificationReplyToDesigner(
  record: MockDesignerCommissionRecord,
  nextClarification: Clarification,
  nowMs: number,
  workspaceCurrency: string,
): void {
  const resumedRunId = record.analysis.id
  const nextRecommendation = buildPollingRecommendation(resumedRunId, nowMs, workspaceCurrency)

  record.analysis = {
    ...record.analysis,
    invalidated: false,
    status: 'Queued',
  }
  record.pollingPlan = {
    mode: 'complete',
    nextDraftTerms: recommendationToDraftTerms(nextRecommendation),
    nextRecommendation,
    pollCount: 0,
  }
  record.commission = {
    ...record.commission,
    analysis: { id: resumedRunId, invalidated: false, status: 'Queued' },
    clarification: structuredClone(nextClarification),
  }
}

/**
 * Synchronize a Guest Client Decline / RequestChanges decision into the Designer Inbox record and
 * release any active Hold tied to that Proposal Version.
 */
export function syncGuestDeclineToDesigner(
  record: MockDesignerCommissionRecord,
  declinedProposal: ProposalVersion,
): void {
  const matched = record.commission.proposalVersions.some(
    version => version.id === declinedProposal.id,
  )
  const updatedVersions = matched
    ? record.commission.proposalVersions.map(version =>
        version.id === declinedProposal.id ? structuredClone(declinedProposal) : version,
      )
    : [structuredClone(declinedProposal), ...record.commission.proposalVersions]

  const updatedHold: Hold | undefined =
    record.commission.hold?.status === 'Active' &&
    record.commission.hold.proposalVersionId === declinedProposal.id
      ? { ...record.commission.hold, status: 'Released' }
      : record.commission.hold

  record.commission = {
    ...record.commission,
    hold: updatedHold,
    proposalVersions: updatedVersions,
  }
}

/**
 * Synchronize a Guest Client Proposal acceptance into the Designer Inbox record: marks the Proposal
 * Version Accepted, locks its Hold, sets Commission status to Agreed, and attaches the Agreement
 * and Project ID.
 */
export function syncGuestAcceptToDesigner(
  record: MockDesignerCommissionRecord,
  acceptance: ProposalAcceptance,
): void {
  const acceptedProposalId = acceptance.agreement.proposalVersionId
  const updatedVersions = record.commission.proposalVersions.map(version =>
    version.id === acceptedProposalId ? { ...version, status: 'Accepted' as const } : version,
  )

  const updatedHold: Hold | undefined =
    record.commission.hold && record.commission.hold.proposalVersionId === acceptedProposalId
      ? { ...record.commission.hold, status: 'Locked' }
      : record.commission.hold

  record.analysis = { ...record.analysis, invalidated: true }
  record.pollingPlan = null
  record.commission = {
    ...record.commission,
    agreement: structuredClone(acceptance.agreement),
    analysis: { ...record.commission.analysis, invalidated: true },
    hold: updatedHold,
    projectId: acceptance.project.id,
    proposalVersions: updatedVersions,
    status: 'Agreed',
  }
}
