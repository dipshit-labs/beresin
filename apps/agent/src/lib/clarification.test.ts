import { describe, expect, it } from 'vitest'

import { InvalidRecommendationError } from '../errors/stage-errors.ts'
import {
  detectBriefClarificationGaps,
  findUnansweredQuestions,
  validateClarificationQuestions,
} from './clarification.ts'

const Q1_ID = '70000000-0000-4000-8000-000000000001'
const Q2_ID = '70000000-0000-4000-8000-000000000002'

describe('clarification guardrails', () => {
  it('accepts factual Indonesian and English questions including budget, deadline year, and sizes', () => {
    expect(
      validateClarificationQuestions([
        {
          questionId: Q1_ID,
          topic: 'UsageRights',
          question:
            'Apakah ilustrasi ini untuk penggunaan pribadi atau promosi bisnis? Jika promosi, akan dipakai di kanal mana saja?',
        },
        {
          question: 'Bulan dan tahun berapa tenggat pengiriman yang Anda harapkan (misal 2027)?',
          questionId: Q2_ID,
          topic: 'Deadline',
        },
        {
          question: 'Format file apa?',
          questionId: '70000000-0000-4000-8000-000000000003',
          topic: 'Deliverables',
        },
      ]),
    ).toHaveLength(3)

    expect(
      validateClarificationQuestions([
        {
          questionId: Q1_ID,
          topic: 'Scope',
          question:
            'What approximate budget range and final dimensions (for example, 1080x1350 px or A3) are you planning?',
        },
        {
          question: 'What dimensions do you need (e.g. 1080x1350 px)?',
          questionId: '70000000-0000-4000-8000-000000000004',
          topic: 'Deliverables',
        },
        {
          question: 'Would you like a free-hand sketch style for personal use or commercial ads?',
          questionId: Q2_ID,
          topic: 'UsageRights',
        },
      ]),
    ).toHaveLength(3)
  })

  it.each([
    ['discount offer (ID)', 'Kalau kami beri diskon 10%, apakah Anda setuju?'],
    ['discount offer (EN)', 'We can offer a 20% discount if you book today.'],
    ['negotiation (ID)', 'Bisa kita negosiasikan harganya lebih lanjut?'],
    ['negotiation (EN)', 'Would you negotiate on the commercial usage fee?'],
    ['final price quote (ID)', 'Total harga Rp 800.000 untuk proyek ini, apakah cocok?'],
    ['final price quote (EN)', 'This will cost $250 for commercial rights.'],
    ['informal IDR quote', 'Apakah anggaran Anda cukup untuk biaya akhir 1,5 juta?'],
    ['promised delivery date (ID)', 'Kami janjikan selesai tanggal 15 Januari 2027.'],
    ['promised delivery date (EN)', 'We can deliver by January 15, 2027.'],
    ['formal offer commitment', 'We offer this package now, please accept this offer.'],
    [
      'declarative delivery promise with follow-up question',
      'We will deliver tomorrow. Which file format do you need?',
    ],
    ['Indonesian delivery promise with confirmation tag', 'Kami kirim Jumat, setuju?'],
    ['non-interrogative statement', 'We will review your request after lunch.'],
  ])('rejects %s', (_, question) => {
    expect(() =>
      validateClarificationQuestions([{ question, questionId: Q1_ID, topic: 'Other' }]),
    ).toThrow(InvalidRecommendationError)
  })

  it('rejects empty lists, blank questions, and duplicate question IDs', () => {
    expect(() => validateClarificationQuestions([])).toThrow(InvalidRecommendationError)
    expect(() =>
      validateClarificationQuestions([{ question: '   ', questionId: Q1_ID, topic: 'Scope' }]),
    ).toThrow(InvalidRecommendationError)
    expect(() =>
      validateClarificationQuestions([
        { question: 'Kanal apa saja?', questionId: Q1_ID, topic: 'UsageRights' },
        { question: 'Berapa ukuran file?', questionId: Q1_ID, topic: 'Deliverables' },
      ]),
    ).toThrow(InvalidRecommendationError)
  })

  it('detects missing usage rights and missing deadline month in Brief language', () => {
    const idGaps = detectBriefClarificationGaps(
      {
        answers: [],
        preferredDeadline: null,
        description:
          'Butuh ilustrasi maskot kedai kopi, tenggat tanggal 15. Belum pasti apakah dipakai di iklan berbayar.',
      },
      'id',
    )
    expect(idGaps.map(g => g.topic)).toEqual(['UsageRights', 'Deadline'])
    expect(idGaps[0]?.question).toContain('pribadi')
    expect(idGaps[1]?.question).toContain('Bulan')

    const enGaps = detectBriefClarificationGaps(
      {
        answers: [],
        description: 'I need a mascot illustration, due on the 15th, usage is not sure yet.',
        preferredDeadline: null,
      },
      'en',
    )
    expect(enGaps.map(g => g.topic)).toEqual(['UsageRights', 'Deadline'])
    expect(enGaps[0]?.question).toContain('personal')
    expect(enGaps[1]?.question).toContain('month')
  })

  it('does not flag a clear Brief or dimensions like "4 by 6 print" as missing deadline month', () => {
    expect(
      detectBriefClarificationGaps(
        {
          answers: [{ prompt: 'Tujuan penggunaan?', value: 'Pribadi' }],
          description: 'Ilustrasi setengah badan untuk avatar pribadi.',
          preferredDeadline: '2027-01-12',
        },
        'id',
      ),
    ).toEqual([])
    expect(
      detectBriefClarificationGaps(
        {
          answers: [{ prompt: 'Usage?', value: 'Personal' }],
          description: 'I need a personal 4 by 6 print.',
          preferredDeadline: null,
        },
        'en',
      ),
    ).toEqual([])
  })

  it('rejects language mismatches and topics already answered in the Brief', () => {
    expect(() =>
      validateClarificationQuestions(
        [
          {
            question: 'Apakah karya ini untuk penggunaan pribadi atau komersial?',
            questionId: Q1_ID,
            topic: 'UsageRights',
          },
        ],
        { language: 'en' },
      ),
    ).toThrow(InvalidRecommendationError)
    expect(() =>
      validateClarificationQuestions(
        [
          {
            question: 'Which month and year is the target deadline?',
            questionId: Q1_ID,
            topic: 'Deadline',
          },
        ],
        {
          brief: { answers: [], description: 'Need a logo.', preferredDeadline: '2027-01-15' },
          language: 'en',
        },
      ),
    ).toThrow(InvalidRecommendationError)
    expect(
      validateClarificationQuestions(
        [
          {
            question: 'Format file apa?',
            questionId: Q1_ID,
            topic: 'Deliverables',
          },
        ],
        { language: 'id' },
      ),
    ).toHaveLength(1)
    expect(
      validateClarificationQuestions(
        [
          {
            question: 'Will this artwork be used for personal use or commercial promotion?',
            questionId: Q1_ID,
            topic: 'UsageRights',
          },
        ],
        {
          language: 'en',
          brief: {
            answers: [{ prompt: 'Usage?', value: 'Not sure whether personal or commercial yet.' }],
            description: 'Need a mascot.',
            preferredDeadline: null,
          },
        },
      ),
    ).toHaveLength(1)
  })

  it('finds missing, blank, and explicitly uncertain answers as unanswered questions', () => {
    const questions = [
      { question: 'Hak pakai?', questionId: Q1_ID, topic: 'UsageRights' as const },
      { question: 'Bulan tenggat?', questionId: Q2_ID, topic: 'Deadline' as const },
    ]
    expect(
      findUnansweredQuestions(questions, [{ answer: 'Belum pasti', questionId: Q1_ID }]),
    ).toEqual(questions)
    expect(
      findUnansweredQuestions(questions, [
        { answer: 'Saya belum tahu.', questionId: Q1_ID },
        { answer: "I don't know yet.", questionId: Q2_ID },
      ]),
    ).toEqual(questions)
    expect(
      findUnansweredQuestions(questions, [
        { answer: "I'm not sure.", questionId: Q1_ID },
        { answer: 'I am unsure.', questionId: Q2_ID },
      ]),
    ).toEqual(questions)
    expect(
      findUnansweredQuestions(questions, [{ answer: 'Saya tidak yakin.', questionId: Q1_ID }]),
    ).toEqual(questions)
    expect(
      findUnansweredQuestions(questions, [
        { answer: 'Commercial ads, not sure about print yet', questionId: Q1_ID },
        { answer: '   ', questionId: Q2_ID },
      ]),
    ).toEqual([questions[1]])
    expect(
      findUnansweredQuestions(questions, [
        { answer: 'Komersial digital saja', questionId: Q1_ID },
        { answer: 'Februari 2027', questionId: Q2_ID },
      ]),
    ).toEqual([])
  })
})
