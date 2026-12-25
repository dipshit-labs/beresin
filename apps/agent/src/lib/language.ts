import type { UsageRightsKind, WarningItem } from '../contracts/messages.ts'

export type BriefLanguage = 'id' | 'en'

const INDONESIAN_MARKERS = new Set([
  'adalah',
  'akan',
  'atau',
  'belum',
  'buat',
  'butuh',
  'dan',
  'dari',
  'dengan',
  'hanya',
  'ingin',
  'ini',
  'itu',
  'jelas',
  'jika',
  'juga',
  'kami',
  'karena',
  'klien',
  'komersial',
  'layanan',
  'lebih',
  'mau',
  'media',
  'mohon',
  'pasti',
  'penggunaan',
  'perlu',
  'pribadi',
  'proyek',
  'satu',
  'saya',
  'sebelum',
  'sesuai',
  'sosial',
  'sudah',
  'tanggal',
  'tidak',
  'tolong',
  'untuk',
  'yang',
])

const ENGLISH_MARKERS = new Set([
  'about',
  'also',
  'and',
  'are',
  'because',
  'before',
  'can',
  'could',
  'for',
  'from',
  'have',
  'into',
  'looking',
  'more',
  'my',
  'need',
  'not',
  'our',
  'please',
  'should',
  'that',
  'the',
  'this',
  'use',
  'using',
  'want',
  'we',
  'will',
  'with',
  'would',
  'you',
  'your',
])

export type DeterministicWarningInput =
  | { code: 'CapacityExceeded'; overlappingCount: number; softLimit: number | null }
  | { code: 'RushDeadline'; preferredDeadline: string; projectedDeliveryDate: string }
  | { budgetAmount: number; code: 'BudgetExceeded'; currency: string; totalAmount: number }
  | { code: 'BriefGap'; unknownCount: number }

/**
 * Detects whether a Brief (and optional custom question answers) is written in English or Bahasa
 * Indonesia. Defaults to Bahasa Indonesia when text is empty, short, ambiguous, or loanword-heavy.
 */
export function detectBriefLanguage(description: string, extraTexts: string[] = []): BriefLanguage {
  const combined = [description, ...extraTexts].join(' ').toLowerCase()
  const tokens = combined.match(/[a-z]+/g) ?? []
  if (tokens.length < 3) {
    return 'id'
  }

  let idHits = 0
  let enHits = 0
  for (const token of tokens) {
    if (INDONESIAN_MARKERS.has(token)) {
      idHits += 1
    }
    if (ENGLISH_MARKERS.has(token)) {
      enHits += 1
    }
  }

  if (enHits >= 2 && enHits > idHits) {
    return 'en'
  }
  return 'id'
}

export function formatDeterministicWarning(
  language: BriefLanguage,
  input: DeterministicWarningInput,
): WarningItem {
  switch (input.code) {
    case 'CapacityExceeded':
      return {
        code: 'CapacityExceeded',
        message:
          language === 'en'
            ? `${input.overlappingCount} active commitments overlap the requested schedule. The soft limit is ${String(input.softLimit)}.`
            : `${input.overlappingCount} komitmen aktif bertabrakan dengan jadwal yang diminta. Batas bersamaan adalah ${String(input.softLimit)}.`,
      }
    case 'RushDeadline':
      return {
        code: 'RushDeadline',
        message:
          language === 'en'
            ? `Target date ${input.preferredDeadline} precedes the standard projection ${input.projectedDeliveryDate}. Rush fee follows structured Service pricing.`
            : `Target ${input.preferredDeadline} lebih awal dari proyeksi normal ${input.projectedDeliveryDate}. Biaya percepatan mengikuti aturan harga layanan.`,
      }
    case 'BudgetExceeded':
      return {
        code: 'BudgetExceeded',
        message:
          language === 'en'
            ? `Recommended total ${input.totalAmount} ${input.currency} exceeds the client budget of ${input.budgetAmount} ${input.currency}.`
            : `Total rekomendasi ${input.totalAmount} ${input.currency} melebihi anggaran klien ${input.budgetAmount} ${input.currency}.`,
      }
    case 'BriefGap':
      return {
        code: 'BriefGap',
        message:
          language === 'en'
            ? `${input.unknownCount} Brief details still need confirmation before sending a Proposal.`
            : `Terdapat ${input.unknownCount} hal pada Brief yang masih perlu dipastikan sebelum Proposal dikirim.`,
      }
  }
}

export function formatUsageRightsTerms(language: BriefLanguage, kind: UsageRightsKind): string {
  if (language === 'en') {
    switch (kind) {
      case 'Personal':
        return 'For personal use only, with no commercial use.'
      case 'Commercial':
        return 'Commercial usage rights within the agreed scope.'
      case 'Unknown':
        return 'Usage rights must be confirmed before sending a Proposal.'
    }
  }

  switch (kind) {
    case 'Personal':
      return 'Untuk penggunaan pribadi, tanpa penggunaan komersial.'
    case 'Commercial':
      return 'Hak pakai komersial sesuai ruang lingkup yang disetujui.'
    case 'Unknown':
      return 'Hak penggunaan perlu dipastikan sebelum Proposal dikirim.'
  }
}

export function formatUnknownUsageRightsDescription(language: BriefLanguage): string {
  return language === 'en'
    ? 'Usage rights scope (personal or commercial) is not yet confirmed.'
    : 'Cakupan hak penggunaan (pribadi atau komersial) belum dikonfirmasi.'
}

export function formatUnansweredClarificationUnknown(
  language: BriefLanguage,
  question: string,
): string {
  return language === 'en'
    ? `Unanswered clarification question: ${question}`
    : `Pertanyaan klarifikasi belum terjawab: ${question}`
}

export function getDefaultMilestoneLabels(language: BriefLanguage): string[] {
  return language === 'en' ? ['Sketch', 'Finalization'] : ['Sketsa', 'Finalisasi']
}

export function getDefaultExclusions(language: BriefLanguage): string[] {
  return language === 'en' ? ['Layered source files'] : ['Berkas sumber berlapis']
}
