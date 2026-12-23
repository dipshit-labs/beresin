import type {
  BriefAnswerInput,
  BriefAttachmentClaim,
  BriefQuestion,
  BriefSubmission,
  Currency,
} from '@/lib/api'

import { getCurrencyMinorUnitDigits, parseInputToMoneyAmount } from '@/lib/catalog-helpers'

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

export function isValidEmailAddress(value: string): boolean {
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

export interface BriefFormValues {
  readonly answers: Readonly<Record<string, string>>
  readonly budgetInput: string
  readonly clientEmail: string
  readonly clientName: string
  readonly description: string
  readonly preferredDeadline: string
}

export interface BriefFormValidationResult {
  readonly errors: Readonly<Record<string, string>>
  readonly submission: BriefSubmission | null
}

export function createInitialBriefFormValues(questions: readonly BriefQuestion[]): BriefFormValues {
  const answers: Record<string, string> = {}
  for (const question of questions) {
    answers[question.key] = ''
  }
  return {
    answers,
    budgetInput: '',
    clientEmail: '',
    clientName: '',
    description: '',
    preferredDeadline: '',
  }
}

export function isValidIsoDateString(value: string): boolean {
  const match = DATE_ONLY_PATTERN.exec(value)
  if (!match) {
    return false
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

export function formatBudgetHint(currency: Currency): string {
  const normalized = currency.trim().toUpperCase() || 'IDR'
  const digits = getCurrencyMinorUnitDigits(normalized)
  if (normalized === 'IDR') {
    return 'Masukkan angka bulat dalam Rupiah tanpa titik/koma, misalnya 500000.'
  }
  if (digits === 0) {
    return `Masukkan angka bulat dalam ${normalized} tanpa desimal.`
  }
  return `Masukkan nominal dalam ${normalized} (maksimal ${digits} angka desimal, misalnya 150.50).`
}

function validateBriefCustomAnswers(
  questions: readonly BriefQuestion[],
  rawAnswers: Readonly<Record<string, string>>,
  errors: Record<string, string>,
): BriefAnswerInput[] {
  const submittedAnswers: BriefAnswerInput[] = []
  for (const question of questions) {
    const rawValue = rawAnswers[question.key] ?? ''
    const normalizedAnswer = question.type === 'single_choice' ? rawValue : rawValue.trim()
    const errorKey = `answers.${question.key}`
    if (question.required && normalizedAnswer.length === 0) {
      errors[errorKey] = 'Pertanyaan ini wajib dijawab sebelum mengirim brief.'
      continue
    }
    if (normalizedAnswer.length === 0) {
      continue
    }
    if (question.type === 'single_choice' && !question.options.includes(normalizedAnswer)) {
      errors[errorKey] = 'Pilih salah satu opsi yang tersedia.'
      continue
    }
    submittedAnswers.push({
      questionKey: question.key,
      value: normalizedAnswer,
    })
  }
  return submittedAnswers
}

function validateOptionalBudget(
  budgetInput: string,
  currency: Currency,
  errors: Record<string, string>,
): number | undefined {
  if (!budgetInput) {
    return undefined
  }
  const parsed = parseInputToMoneyAmount(budgetInput, currency)
  if (parsed === null) {
    errors['budget.amount'] = `Nominal anggaran tidak valid untuk mata uang ${currency}.`
    return undefined
  }
  return parsed
}

export function validateBriefFormValues(
  values: BriefFormValues,
  questions: readonly BriefQuestion[],
  currency: Currency,
  attachments: readonly BriefAttachmentClaim[] = [],
): BriefFormValidationResult {
  const errors: Record<string, string> = {}
  const clientName = values.clientName.trim()
  const clientEmail = values.clientEmail.trim()
  const description = values.description.trim()
  const preferredDeadline = values.preferredDeadline.trim()
  const budgetInput = values.budgetInput.trim()

  if (!clientName) {
    errors.clientName = 'Masukkan nama lengkap atau nama panggilan Anda.'
  }
  if (!clientEmail) {
    errors.clientEmail = 'Masukkan alamat email aktif untuk menerima tautan verifikasi.'
  } else if (!isValidEmailAddress(clientEmail)) {
    errors.clientEmail = 'Format email belum valid. Gunakan format seperti nama@contoh.com.'
  }
  if (!description) {
    errors.description =
      'Jelaskan kebutuhan proyek, gaya visual, atau ruang lingkup yang diinginkan.'
  }
  if (preferredDeadline && !isValidIsoDateString(preferredDeadline)) {
    errors.preferredDeadline = 'Pilih tanggal tenggat yang valid (format YYYY-MM-DD).'
  }

  const parsedBudgetAmount = validateOptionalBudget(budgetInput, currency, errors)
  const submittedAnswers = validateBriefCustomAnswers(questions, values.answers, errors)

  if (Object.keys(errors).length > 0) {
    return { errors, submission: null }
  }

  const submission: BriefSubmission = {
    clientEmail,
    clientName,
    description,
    ...(preferredDeadline ? { preferredDeadline } : {}),
    ...(parsedBudgetAmount !== undefined
      ? { budget: { amount: parsedBudgetAmount, currency } }
      : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(submittedAnswers.length > 0 ? { answers: submittedAnswers } : {}),
  }

  return { errors: {}, submission }
}

export function formatDesignerDisplayName(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}
