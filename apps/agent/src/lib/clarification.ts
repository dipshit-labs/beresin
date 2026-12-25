import type {
  BriefGapTopic,
  ClarificationQuestion,
  UsageRightsKind,
} from '../contracts/messages.ts'
import type { BriefLanguage } from './language.ts'

import { randomUUID } from 'node:crypto'

import { InvalidRecommendationError } from '../errors.ts'

const VALID_TOPICS = new Set<BriefGapTopic>([
  'UsageRights',
  'Scope',
  'Deadline',
  'Deliverables',
  'Budget',
  'Other',
])

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Block negotiation, discounts, final price quotes, formal offers, and delivery promises in ID/EN.
const DISALLOWED_CLARIFICATION_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  {
    label: 'negotiation',
    pattern:
      /\b(nego|negosiasi|negosiasikan|menawar|tawar[- ]menawar|negotiate|negotiation|bargain|counter[- ]?offer|meet in the middle|kesepakatan harga|deal harga|compromise on price)\b/i,
  },
  {
    label: 'discount',
    pattern:
      /\b(diskon|discount|potongan harga|price cut|reduced price|lower the price|turun(?:kan)? harga|harga khusus|special price|special offer|penawaran khusus|promo(?:tion)? price|cashback|rebate|waive|gratis(?:kan)?|free of charge|complimentary|bonus gratis|best price|harga terbaik|harga spesial)\b/i,
  },
  {
    label: 'final price quote',
    pattern:
      /\b(harga final|final price|total harga|total biaya|biaya akhir|total price|final quote|quoted price|fixed price|harga pasti|harga tetap|kami kenakan|akan dikenakan|biayanya adalah|harganya adalah|biaya total|will cost|total cost is|price is|costs around|quote you|we charge|i charge|our fee is|my fee is|seharga|senilai|tarifnya)\b/i,
  },
  {
    label: 'currency quote',
    pattern:
      /(?:^|[^\p{L}])(?:rp\.?\s?\d|idr\s?\d|usd\s?\d|\$\s?\d|€\s?\d|£\s?\d)|\b\d+(?:[.,]\d+)?\s*(?:ribu|rb|juta|jt|rupiah|dollars?|usd|idr)\b/iu,
  },
  {
    label: 'promised delivery date',
    pattern:
      /\b(kami janjikan|saya janjikan|dijamin selesai|pasti selesai|garansi selesai|jaminan tanggal|akan selesai (?:pada|di|tanggal)|siap dikirim (?:pada|di|tanggal)|bisa dikirim (?:pada|di|tanggal)|bisa selesai (?:pada|di|tanggal)|we promise|i promise|we guarantee|i guarantee|guaranteed delivery|will deliver (?:on|by)|will be delivered (?:on|by)|will be ready (?:on|by)|can deliver (?:on|by)|committed delivery|delivery is guaranteed)\b/i,
  },
  {
    label: 'offer commitment',
    pattern:
      /\b(kami tawarkan|saya tawarkan|we offer|i offer|we can offer|i can offer|accept this offer|terima penawaran ini|pesan kapasitas|reserve capacity|book your slot)\b/i,
  },
]

const MONTH_NAME_PATTERN =
  '(?:jan|feb|mar|apr|mei|may|jun|jul|agu|aug|sep|okt|oct|nov|des|dec|\\d{4})'

const MISSING_MONTH_DEADLINE_ID = new RegExp(
  `\\b(?:tenggat|deadline|tanggal)\\s+\\d{1,2}(?!\\s+${MONTH_NAME_PATTERN})\\b`,
  'i',
)
const MISSING_MONTH_DEADLINE_EN = new RegExp(
  `\\b(?:due|deadline|by)\\s+(?:on\\s+)?(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?(?!\\s+(?:of\\s+)?${MONTH_NAME_PATTERN})\\b`,
  'i',
)

const UNCERTAIN_ANSWER_PATTERN =
  /^(?:tidak tahu|belum tahu|belum pasti|belum jelas|belum yakin|n\/a|skip|lewati|not sure|unsure|unknown|don'?t know|tbd|to be decided|not yet decided|masih belum pasti|still unsure)[.!\s]*$/i

export function statedUsageRights(value: string): UsageRightsKind | undefined {
  if (/komersial|commercial/i.test(value)) return 'Commercial'
  if (/pribadi|personal/i.test(value)) return 'Personal'
  return undefined
}

export function inferUsageRights(brief: {
  answers: readonly { value: string }[]
  description: string
}): UsageRightsKind {
  for (const { value } of brief.answers) {
    const kind = statedUsageRights(value)
    if (kind) return kind
  }
  if (/belum pasti|belum jelas|not sure|unsure|undecided|unclear/i.test(brief.description)) {
    return 'Unknown'
  }
  if (/brand|promosi|iklan|commercial|marketing/i.test(brief.description)) return 'Commercial'
  return statedUsageRights(brief.description) ?? 'Unknown'
}

/**
 * Validates that proposed Clarification questions are non-empty, uniquely identified, and limited
 * strictly to missing Brief facts (never negotiating, discounting, quoting prices, or promising
 * delivery dates).
 */
export function validateClarificationQuestions(
  questions: readonly ClarificationQuestion[],
): ClarificationQuestion[] {
  if (questions.length === 0) {
    throw new InvalidRecommendationError('Clarification requires at least one question')
  }

  const seenIds = new Set<string>()
  return questions.map(item => {
    const questionId = item.questionId.trim()
    const question = item.question.trim()
    if (!UUID_PATTERN.test(questionId)) {
      throw new InvalidRecommendationError('Clarification questionId must be a valid UUID')
    }
    if (seenIds.has(questionId)) {
      throw new InvalidRecommendationError('Clarification questionId values must be unique')
    }
    seenIds.add(questionId)

    if (!VALID_TOPICS.has(item.topic)) {
      throw new InvalidRecommendationError('Clarification question topic is invalid')
    }
    if (!question) {
      throw new InvalidRecommendationError('Clarification question must not be blank')
    }

    for (const rule of DISALLOWED_CLARIFICATION_PATTERNS) {
      if (rule.pattern.test(question)) {
        throw new InvalidRecommendationError(
          `Clarification question violates guardrail (${rule.label})`,
        )
      }
    }

    return {
      question,
      questionId,
      topic: item.topic,
    }
  })
}

export function detectBriefClarificationGaps(
  brief: {
    answers: readonly { prompt: string; value: string }[]
    description: string
    preferredDeadline: string | null
  },
  language: BriefLanguage,
): ClarificationQuestion[] {
  const questions: ClarificationQuestion[] = []
  const english = language === 'en'

  if (inferUsageRights(brief) === 'Unknown') {
    questions.push({
      questionId: randomUUID(),
      topic: 'UsageRights',
      question: english
        ? 'Will this artwork be used for personal use or commercial promotion? If commercial, which channels will it appear on?'
        : 'Apakah karya ini untuk penggunaan pribadi atau promosi komersial? Jika komersial, akan dipakai di kanal mana saja?',
    })
  }

  if (
    brief.preferredDeadline === null &&
    (MISSING_MONTH_DEADLINE_ID.test(brief.description) ||
      MISSING_MONTH_DEADLINE_EN.test(brief.description))
  ) {
    questions.push({
      questionId: randomUUID(),
      topic: 'Deadline',
      question: english
        ? 'What target month and year do you expect for the delivery deadline?'
        : 'Bulan dan tahun berapa tenggat waktu yang Anda harapkan?',
    })
  }

  return questions.length > 0 ? validateClarificationQuestions(questions) : []
}

export function findUnansweredQuestions(
  questions: readonly ClarificationQuestion[],
  answers: readonly { answer: string; questionId: string }[] | null | undefined,
): ClarificationQuestion[] {
  const answerById = new Map((answers ?? []).map(item => [item.questionId, item.answer.trim()]))
  return questions.filter(question => {
    const answer = answerById.get(question.questionId)
    if (!answer) return true
    return UNCERTAIN_ANSWER_PATTERN.test(answer)
  })
}
