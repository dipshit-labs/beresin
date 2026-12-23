/**
 * Canonical status enums aligned with `contracts/http/v1/schemas/`.
 *
 * - AgentRunStatus: `commissions.yaml#/AgentRunStatus`
 * - CommissionStatus: `common.yaml#/CommissionStatus`
 * - ProposalStatus: `commissions.yaml#/ProposalVersion/properties/status`
 * - ProjectStatus: `common.yaml#/ProjectStatus`
 */

export const AGENT_RUN_STATUSES = [
  'Queued',
  'Running',
  'WaitingClarification',
  'Completed',
  'Failed',
] as const

export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number]

export const COMMISSION_STATUSES = ['Open', 'Agreed', 'Completed', 'Closed'] as const

export type CommissionStatus = (typeof COMMISSION_STATUSES)[number]

export const PROPOSAL_STATUSES = ['Valid', 'Accepted', 'Superseded', 'Declined', 'Expired'] as const

export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number]

export const PROJECT_STATUSES = ['To Do', 'In Progress', 'In Review', 'Completed'] as const

export type ProjectStatus = (typeof PROJECT_STATUSES)[number]

export type StatusFamily = 'agent' | 'commission' | 'proposal' | 'project'

export interface StatusMetadata {
  readonly description: string
  readonly family: StatusFamily
  readonly familyLabel: string
  readonly label: string
}

export const AGENT_RUN_STATUS_META: Record<AgentRunStatus, StatusMetadata> = {
  Completed: {
    description: 'Analisis Commission Agent selesai dan rekomendasi draf siap ditinjau desainer.',
    family: 'agent',
    familyLabel: 'Agen',
    label: 'Analisis selesai',
  },
  Failed: {
    family: 'agent',
    familyLabel: 'Agen',
    label: 'Analisis gagal',
    description:
      'Analisis agen gagal diproses. Desainer tetap dapat meninjau atau menyusun draf secara manual.',
  },
  Queued: {
    description: 'Permintaan masuk antrean analisis Commission Agent.',
    family: 'agent',
    familyLabel: 'Agen',
    label: 'Antre analisis',
  },
  Running: {
    description: 'Commission Agent sedang membaca brief, aturan layanan, dan kapasitas jadwal.',
    family: 'agent',
    familyLabel: 'Agen',
    label: 'Sedang menganalisis',
  },
  WaitingClarification: {
    description: 'Menunggu jawaban klarifikasi dari klien atas detail brief yang belum lengkap.',
    family: 'agent',
    familyLabel: 'Agen',
    label: 'Menunggu klarifikasi',
  },
}

export const COMMISSION_STATUS_META: Record<CommissionStatus, StatusMetadata> = {
  Agreed: {
    description: 'Klien telah menyetujui versi proposal dan proyek resmi dibuka.',
    family: 'commission',
    familyLabel: 'Komisi',
    label: 'Disepakati',
  },
  Closed: {
    description: 'Permintaan ditutup sebelum ada kesepakatan; riwayat tetap disimpan.',
    family: 'commission',
    familyLabel: 'Komisi',
    label: 'Ditutup',
  },
  Completed: {
    description: 'Seluruh pekerjaan dan penyerahan akhir telah diterima klien.',
    family: 'commission',
    familyLabel: 'Komisi',
    label: 'Selesai',
  },
  Open: {
    description: 'Komisi masih terbuka pada tahap peninjauan, draf, atau negosiasi proposal.',
    family: 'commission',
    familyLabel: 'Komisi',
    label: 'Terbuka',
  },
}

export const PROPOSAL_STATUS_META: Record<ProposalStatus, StatusMetadata> = {
  Accepted: {
    description: 'Versi proposal ini telah disetujui klien menjadi kesepakatan resmi.',
    family: 'proposal',
    familyLabel: 'Proposal',
    label: 'Diterima',
  },
  Declined: {
    description: 'Klien menolak atau meminta perubahan pada versi proposal ini.',
    family: 'proposal',
    familyLabel: 'Proposal',
    label: 'Ditolak',
  },
  Expired: {
    description: 'Masa berlaku proposal telah habis dan reservasi kapasitas dilepas.',
    family: 'proposal',
    familyLabel: 'Proposal',
    label: 'Kedaluwarsa',
  },
  Superseded: {
    description: 'Digantikan oleh versi proposal yang lebih baru.',
    family: 'proposal',
    familyLabel: 'Proposal',
    label: 'Digantikan',
  },
  Valid: {
    description: 'Versi proposal aktif yang masih dapat diterima atau ditolak klien.',
    family: 'proposal',
    familyLabel: 'Proposal',
    label: 'Berlaku',
  },
}

export const PROJECT_STATUS_META: Record<ProjectStatus, StatusMetadata> = {
  Completed: {
    description: 'Klien telah menyetujui penyerahan akhir dan proyek selesai.',
    family: 'project',
    familyLabel: 'Proyek',
    label: 'Selesai',
  },
  'In Progress': {
    description: 'Desainer sedang mengerjakan proyek sesuai kesepakatan.',
    family: 'project',
    familyLabel: 'Proyek',
    label: 'Sedang dikerjakan',
  },
  'In Review': {
    description: 'Hasil kerja sedang ditinjau oleh klien.',
    family: 'project',
    familyLabel: 'Proyek',
    label: 'Dalam peninjauan',
  },
  'To Do': {
    description: 'Proyek telah dibuat dari kesepakatan dan siap dimulai.',
    family: 'project',
    familyLabel: 'Proyek',
    label: 'Belum dimulai',
  },
}
