import type {
  BriefGapTopic,
  ClarificationQuestion,
  UsageRightsKind,
} from '../contracts/messages.ts'
import type { BriefLanguage } from './language.ts'

import { randomUUID } from 'node:crypto'

import { BRIEF_GAP_TOPICS } from '../contracts/messages.ts'
import { InvalidRecommendationError } from '../errors/stage-errors.ts'

const VALID_TOPICS = new Set<string>(BRIEF_GAP_TOPICS)

export function isBriefGapTopic(value: unknown): value is BriefGapTopic {
  return typeof value === 'string' && VALID_TOPICS.has(value)
}

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
      /\b(kami janjikan|saya janjikan|dijamin selesai|pasti selesai|garansi selesai|jaminan tanggal|akan selesai|siap dikirim|bisa dikirim|bisa selesai|kami kirim|saya kirim|kami selesaikan|saya selesaikan|pengiriman (?:besok|lusa|hari ini|senin|selasa|rabu|kamis|jumat|sabtu|minggu|tanggal)|we promise|i promise|we guarantee|i guarantee|guaranteed delivery|will deliver|we(?:'ll| will) deliver|i(?:'ll| will) deliver|will be delivered|will be ready|can deliver|committed delivery|delivery is guaranteed)\b/i,
  },
  {
    label: 'offer commitment',
    pattern:
      /\b(kami tawarkan|saya tawarkan|we offer|i offer|we can offer|i can offer|accept this offer|terima penawaran ini|pesan kapasitas|reserve capacity|book your slot|setuju\?|is that okay|deal\?)\b/i,
  },
]

const MONTH_NAME_PATTERN =
  '(?:jan|feb|mar|apr|mei|may|jun|jul|agu|aug|sep|okt|oct|nov|des|dec|\\d{4})'

const MISSING_MONTH_DEADLINE_ID = new RegExp(
  `\\b(?:tenggat|deadline|tanggal)\\s+\\d{1,2}(?!\\s+${MONTH_NAME_PATTERN})\\b`,
  'i',
)
// Require explicit deadline wording or ordinal day suffix so dimensions like "4 by 6 print" do not match.
const MISSING_MONTH_DEADLINE_EN = new RegExp(
  `(?:\\b(?:due|deadline)\\s+(?:on\\s+)?(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?|\\bby\\s+(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th))(?!\\s+(?:of\\s+)?${MONTH_NAME_PATTERN})\\b`,
  'i',
)

const UNCERTAIN_ANSWER_PATTERN =
  /^(?:(?:maaf|sorry|saya|aku|kami|we(?:\s+are|['’]re)?|i(?:\s+am|['’]m)?|masih|still|currently|sepertinya|probably|maybe|mungkin)[,\s]+)*(?:tidak tahu|belum tahu|belum pasti|tidak pasti|belum jelas|tidak jelas|belum yakin|tidak yakin|kurang yakin|n\/a|skip|lewati|not sure|unsure|unknown|unclear|undecided|don['’]?t know|tbd|to be decided|not yet decided)(?:\s+(?:yet|lagi|dulu|nih|ya|juga|sekarang|saat ini|at this time|right now|for now))*[.!\s]*$/i

const UNCERTAIN_USAGE_PATTERN =
  /\b(?:belum pasti|belum jelas|belum tahu|tidak tahu|belum yakin|tidak yakin|kurang yakin|not sure|unsure|undecided|unclear|don['’]?t know|tbd)\b/i

const ABBREVIATION_PERIOD_PATTERN =
  /\b(?:e\.g\.|i\.e\.|etc\.|vs\.|no\.|rp\.|mis\.|dll\.|dsb\.|dkk\.|dr\.|mr\.|mrs\.|ms\.|prof\.|approx\.)(?=\s)/gi

const INDONESIAN_QUESTION_HINT =
  /\b(?:apakah|apa|berapa|kapan|bagaimana|di mana|mana|mengapa|kenapa|siapa|yang|untuk|pribadi|komersial|tenggat|bulan|ukuran|jumlah|saja|atau)\b/i
const ENGLISH_QUESTION_HINT =
  /\b(?:which|what|when|where|how|will this|are you|is this|would you|personal|commercial|deadline|month|dimensions)\b/i

export interface BriefGapInput {
  answers: readonly { prompt: string; value: string }[]
  description: string
  preferredDeadline: string | null
}

export interface ClarificationValidationContext {
  brief?: BriefGapInput
  language?: BriefLanguage
}

export function renderCanonicalGapQuestion(
  topic: 'UsageRights' | 'Deadline',
  language: BriefLanguage,
): string {
  const english = language === 'en'
  if (topic === 'UsageRights') {
    return english
      ? 'Will this artwork be used for personal use or commercial promotion? If commercial, which channels will it appear on?'
      : 'Apakah karya ini untuk penggunaan pribadi atau promosi komersial? Jika komersial, akan dipakai di kanal mana saja?'
  }
  return english
    ? 'What target month and year do you expect for the delivery deadline?'
    : 'Bulan dan tahun berapa tenggat waktu yang Anda harapkan?'
}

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
    if (UNCERTAIN_USAGE_PATTERN.test(value)) continue
    const kind = statedUsageRights(value)
    if (kind) return kind
  }
  if (UNCERTAIN_USAGE_PATTERN.test(brief.description)) {
    return 'Unknown'
  }
  if (/brand|promosi|iklan|commercial|marketing/i.test(brief.description)) return 'Commercial'
  return statedUsageRights(brief.description) ?? 'Unknown'
}

function hasMissingDeadlineMonth(brief: BriefGapInput): boolean {
  return (
    brief.preferredDeadline === null &&
    (MISSING_MONTH_DEADLINE_ID.test(brief.description) ||
      MISSING_MONTH_DEADLINE_EN.test(brief.description))
  )
}

function assertInterrogativeOnly(question: string): void {
  if (!question.endsWith('?')) {
    throw new InvalidRecommendationError('Clarification question must be a question ending with ?')
  }
  const masked = question.replace(ABBREVIATION_PERIOD_PATTERN, match =>
    match.replace(/\./g, '\u2024'),
  )
  const sentences = masked
    .split(/(?<=[.!?])\s+/)
    .map(part => part.trim())
    .filter(Boolean)
  if (sentences.some(sentence => !sentence.endsWith('?'))) {
    throw new InvalidRecommendationError(
      'Clarification question must only contain fact-gathering questions',
    )
  }
}

function assertLanguageMatch(question: string, language: BriefLanguage): void {
  const hasId = INDONESIAN_QUESTION_HINT.test(question)
  const hasEn = ENGLISH_QUESTION_HINT.test(question)
  if (language === 'id' && hasEn && !hasId) {
    throw new InvalidRecommendationError(
      'Clarification question must match the Brief language (id)',
    )
  }
  if (language === 'en' && hasId && !hasEn) {
    throw new InvalidRecommendationError(
      'Clarification question must match the Brief language (en)',
    )
  }
}

function assertMissingBriefFact(topic: BriefGapTopic, brief: BriefGapInput): void {
  if (topic === 'UsageRights' && inferUsageRights(brief) !== 'Unknown') {
    throw new InvalidRecommendationError(
      'Clarification question requests UsageRights that are already specified in the Brief',
    )
  }
  if (topic === 'Deadline' && brief.preferredDeadline !== null) {
    throw new InvalidRecommendationError(
      'Clarification question requests Deadline that is already specified in the Brief',
    )
  }
}

/**
 * Validates that proposed Clarification questions are non-empty, uniquely identified,
 * interrogative, in the Brief's language, targeted at missing facts, and free of negotiation,
 * discounts, prices, or delivery promises.
 */
export function validateClarificationQuestions(
  questions: readonly ClarificationQuestion[],
  context: ClarificationValidationContext = {},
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
    assertInterrogativeOnly(question)
    if (context.language) assertLanguageMatch(question, context.language)
    if (context.brief) assertMissingBriefFact(item.topic, context.brief)

    return {
      question,
      questionId,
      topic: item.topic,
    }
  })
}

export function detectBriefClarificationGaps(
  brief: BriefGapInput,
  language: BriefLanguage,
): ClarificationQuestion[] {
  const questions: ClarificationQuestion[] = []

  if (inferUsageRights(brief) === 'Unknown') {
    questions.push({
      question: renderCanonicalGapQuestion('UsageRights', language),
      questionId: randomUUID(),
      topic: 'UsageRights',
    })
  }

  if (hasMissingDeadlineMonth(brief)) {
    questions.push({
      question: renderCanonicalGapQuestion('Deadline', language),
      questionId: randomUUID(),
      topic: 'Deadline',
    })
  }

  return questions.length > 0 ? validateClarificationQuestions(questions, { brief, language }) : []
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
