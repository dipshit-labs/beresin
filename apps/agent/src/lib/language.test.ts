import { describe, expect, it } from 'vitest'

import {
  detectBriefLanguage,
  formatDeterministicWarning,
  formatUnknownUsageRightsDescription,
  formatUsageRightsTerms,
  getDefaultExclusions,
  getDefaultMilestoneLabels,
} from './language.ts'

describe('detectBriefLanguage', () => {
  it('detects Bahasa Indonesia Briefs', () => {
    expect(
      detectBriefLanguage('Ilustrasi setengah badan satu karakter untuk avatar pribadi.'),
    ).toBe('id')
    expect(
      detectBriefLanguage(
        'Saya butuh desain maskot untuk promosi kedai kopi yang akan buka bulan depan.',
        ['Penggunaan komersial untuk media sosial'],
      ),
    ).toBe('id')
  })

  it('detects clearly English Briefs including custom question answers', () => {
    expect(
      detectBriefLanguage(
        'I need a half-body character illustration for my streaming channel and merchandise.',
      ),
    ).toBe('en')
    expect(
      detectBriefLanguage('Character mascot design for our coffee shop launch.', [
        'We will use it for commercial promotion on social media and printed menus.',
      ]),
    ).toBe('en')
  })

  it('defaults to Bahasa Indonesia when input is empty, short, ambiguous, or loanword-heavy', () => {
    expect(detectBriefLanguage('')).toBe('id')
    expect(detectBriefLanguage('   ')).toBe('id')
    expect(detectBriefLanguage('Avatar')).toBe('id')
    expect(detectBriefLanguage('Logo mascot avatar 1x PNG')).toBe('id')
    expect(detectBriefLanguage('Mascot coffee shop brand')).toBe('id')
    expect(detectBriefLanguage('Ilustrasi commercial untuk social media promotion')).toBe('id')
  })
})

describe('localized deterministic copy helpers', () => {
  it('formats all four warning codes in Bahasa Indonesia and English', () => {
    const idCapacity = formatDeterministicWarning('id', {
      code: 'CapacityExceeded',
      overlappingCount: 3,
      softLimit: 2,
    })
    expect(idCapacity.code).toBe('CapacityExceeded')
    expect(idCapacity.message).toContain('3')
    expect(idCapacity.message).toContain('2')

    const enCapacity = formatDeterministicWarning('en', {
      code: 'CapacityExceeded',
      overlappingCount: 3,
      softLimit: 2,
    })
    expect(enCapacity.code).toBe('CapacityExceeded')
    expect(enCapacity.message).toContain('3')
    expect(enCapacity.message).toContain('2')
    expect(enCapacity.message).not.toBe(idCapacity.message)

    const idRush = formatDeterministicWarning('id', {
      code: 'RushDeadline',
      preferredDeadline: '2027-01-15',
      projectedDeliveryDate: '2027-01-19',
    })
    const enRush = formatDeterministicWarning('en', {
      code: 'RushDeadline',
      preferredDeadline: '2027-01-15',
      projectedDeliveryDate: '2027-01-19',
    })
    expect(idRush.message).toContain('2027-01-15')
    expect(enRush.message).toContain('2027-01-19')
    expect(enRush.message).not.toBe(idRush.message)

    const idBudget = formatDeterministicWarning('id', {
      budgetAmount: 1_000_000,
      code: 'BudgetExceeded',
      currency: 'IDR',
      totalAmount: 1_350_000,
    })
    const enBudget = formatDeterministicWarning('en', {
      budgetAmount: 1_000_000,
      code: 'BudgetExceeded',
      currency: 'IDR',
      totalAmount: 1_350_000,
    })
    expect(idBudget.message).toContain('1350000')
    expect(enBudget.message).toContain('1000000')
    expect(enBudget.message).not.toBe(idBudget.message)

    const idGap = formatDeterministicWarning('id', { code: 'BriefGap', unknownCount: 2 })
    const enGap = formatDeterministicWarning('en', { code: 'BriefGap', unknownCount: 2 })
    expect(idGap.message).toContain('2')
    expect(enGap.message).toContain('2')
    expect(enGap.message).not.toBe(idGap.message)
  })

  it('returns localized usage rights terms, unknown descriptions, milestones, and exclusions', () => {
    for (const kind of ['Personal', 'Commercial', 'Unknown'] as const) {
      const idTerms = formatUsageRightsTerms('id', kind)
      const enTerms = formatUsageRightsTerms('en', kind)
      expect(idTerms.length).toBeGreaterThan(0)
      expect(enTerms.length).toBeGreaterThan(0)
      expect(enTerms).not.toBe(idTerms)
    }

    expect(formatUnknownUsageRightsDescription('id')).not.toBe(
      formatUnknownUsageRightsDescription('en'),
    )
    expect(getDefaultMilestoneLabels('id')).not.toEqual(getDefaultMilestoneLabels('en'))
    expect(getDefaultExclusions('id')).not.toEqual(getDefaultExclusions('en'))
  })
})
