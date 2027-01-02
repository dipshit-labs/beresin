import type { ValidationIssue } from '@/features/service-authoring/service-authoring-model'
import type {
  AuthorizedAddOnGroup,
  PublicServicePricingBasis,
  RequestFormField,
  ServiceRequestFormAuthoringConfig,
} from '@/lib/api/service-authoring-v2'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  computeFileUploadBudget,
  createDefaultRequestFormField,
  evaluateRequestFormRevisionImpact,
  inspectChoiceOptionLinkStatus,
  isValidCalendarDate,
  isValidCanonicalRequestFormConfiguration,
  isValidRequestFormField,
  linkChoiceOptionToAddOn,
  makeRawInputKey,
  parseStrictFiniteNumber,
  parseStrictPositiveInt,
  projectRequestFormClientPreview,
  removeChoiceOptionWithLinkCleanup,
  removeFieldWithLinkCleanup,
  reorderRequestFormFields,
  validateRequestFormDraft,
} from './request-form-model'

interface ConformanceFixtures {
  readonly forms: {
    readonly emptyRev1: {
      readonly fields: readonly RequestFormField[]
      readonly schemaVersion: 2
      readonly serviceId: string
      readonly serviceRevision: number
    }
    readonly rev2: {
      readonly fields: readonly RequestFormField[]
      readonly schemaVersion: 2
      readonly serviceId: string
      readonly serviceRevision: number
    }
  }
  readonly invalidRequestFormMutations: readonly {
    readonly id: string
    readonly key: string
    readonly index?: number
    readonly optionIndex?: number
    readonly target: 'root' | 'field' | 'option' | 'fieldConstraints'
    readonly value: unknown
  }[]
  readonly pricingBases: {
    readonly emptyPublicRev1: PublicServicePricingBasis
    readonly publicRev2: PublicServicePricingBasis
    readonly authorizedRev2: {
      readonly addOnGroups: readonly AuthorizedAddOnGroup[]
      readonly baseEstimatedTurnaroundWorkingDays: number
      readonly basePrice: { readonly amount: number; readonly currency: string }
      readonly serviceId: string
      readonly serviceRevision: number
    }
  }
}

const fixturesPath = resolve(
  process.cwd(),
  '../../contracts/request-form/v2/conformance-cases.json',
)
const conformance = JSON.parse(readFileSync(fixturesPath, 'utf8')) as ConformanceFixtures

describe('Request Form v2 contract fixtures & validator parity', () => {
  it('accepts canonical emptyRev1 and rev2 forms paired with their pricing bases', () => {
    expect(
      isValidCanonicalRequestFormConfiguration(
        conformance.forms.emptyRev1,
        conformance.pricingBases.emptyPublicRev1,
      ),
    ).toBe(true)

    expect(
      isValidCanonicalRequestFormConfiguration(
        conformance.forms.rev2,
        conformance.pricingBases.publicRev2,
      ),
    ).toBe(true)

    expect(
      isValidCanonicalRequestFormConfiguration(
        conformance.forms.rev2,
        conformance.pricingBases.authorizedRev2,
      ),
    ).toBe(true)

    const issues: ValidationIssue[] = []
    validateRequestFormDraft(
      conformance.pricingBases.authorizedRev2.addOnGroups,
      { fields: conformance.forms.rev2.fields, schemaVersion: 2 },
      issues,
    )
    expect(issues).toEqual([])
  })

  it('rejects every invalidRequestFormMutations fixture from contracts/request-form/v2', () => {
    expect(conformance.invalidRequestFormMutations.length).toBeGreaterThanOrEqual(25)

    for (const mutation of conformance.invalidRequestFormMutations) {
      const cloned = structuredClone(conformance.forms.rev2) as unknown as Record<string, unknown>
      const fields = cloned.fields as Record<string, unknown>[]

      if (mutation.target === 'root') {
        cloned[mutation.key] = mutation.value
      } else if (mutation.target === 'field' && mutation.index !== undefined) {
        fields[mutation.index]![mutation.key] = mutation.value
      } else if (
        mutation.target === 'option' &&
        mutation.index !== undefined &&
        mutation.optionIndex !== undefined
      ) {
        const opts = fields[mutation.index]!.options as Record<string, unknown>[]
        opts[mutation.optionIndex]![mutation.key] = mutation.value
      } else if (mutation.target === 'fieldConstraints' && mutation.index !== undefined) {
        const constraints = fields[mutation.index]!.constraints as Record<string, unknown>
        constraints[mutation.key] = mutation.value
      }

      expect(
        isValidCanonicalRequestFormConfiguration(cloned, conformance.pricingBases.publicRev2),
        `Mutation "${mutation.id}" must be rejected`,
      ).toBe(false)
    }
  })

  it('enforces Unicode code-point length limits without UTF-16 truncation bugs', () => {
    // 200 emoji code points = 400 UTF-16 code units, must be ACCEPTED by Unicode code-point limit (200)
    const exact200Emoji = '🎨'.repeat(200)
    const over201Emoji = '🎨'.repeat(201)

    const validField = {
      ...createDefaultRequestFormField('short_text'),
      label: exact200Emoji,
    }
    const invalidField = {
      ...createDefaultRequestFormField('short_text'),
      label: over201Emoji,
    }

    expect(isValidRequestFormField(validField)).toBe(true)
    expect(isValidRequestFormField(invalidField)).toBe(false)

    const issuesValid: ValidationIssue[] = []
    validateRequestFormDraft([], { fields: [validField], schemaVersion: 2 }, issuesValid)
    expect(issuesValid).toEqual([])

    const issuesInvalid: ValidationIssue[] = []
    validateRequestFormDraft([], { fields: [invalidField], schemaVersion: 2 }, issuesInvalid)
    expect(issuesInvalid.some(issue => issue.pointer === '/requestFormConfig/fields/0/label')).toBe(
      true,
    )
  })

  it('rejects reversed text/choice/number/date ranges, empty integerOnly intervals, and invalid calendar dates', () => {
    expect(isValidCalendarDate('2027-02-28')).toBe(true)
    expect(isValidCalendarDate('2028-02-29')).toBe(true)
    expect(isValidCalendarDate('2027-02-29')).toBe(false)
    expect(isValidCalendarDate('2027-02-30')).toBe(false)
    expect(isValidCalendarDate('0000-01-01')).toBe(false)

    expect(parseStrictFiniteNumber('12.5')).toEqual({ ok: true, value: 12.5 })
    expect(parseStrictFiniteNumber('Infinity')).toEqual({ ok: false })
    expect(parseStrictFiniteNumber('1e500')).toEqual({ ok: false })
    expect(parseStrictFiniteNumber('12abc')).toEqual({ ok: false })
    expect(parseStrictPositiveInt('5')).toEqual({ ok: true, value: 5 })
    expect(parseStrictPositiveInt('0')).toEqual({ ok: false })
    expect(parseStrictPositiveInt('9007199254740993')).toEqual({ ok: false })

    const reversedText = {
      ...createDefaultRequestFormField('short_text'),
      constraints: { maxLength: 5, minLength: 10 },
    }
    const invalidMulti = {
      ...createDefaultRequestFormField('multiple_choice'),
      constraints: { maxSelections: 3, minSelections: 1 }, // only 2 options
    }
    const emptyIntegerRange = {
      ...createDefaultRequestFormField('number'),
      constraints: { integerOnly: true, max: 1.8, min: 1.2 },
    }
    const validIntegerRange = {
      ...createDefaultRequestFormField('number'),
      constraints: { integerOnly: true, max: 2.1, min: 1.2 },
    }
    const reversedDate = {
      ...createDefaultRequestFormField('date'),
      constraints: { maxDate: '2027-02-01', minDate: '2027-03-01' },
    }

    expect(isValidRequestFormField(reversedText)).toBe(false)
    expect(isValidRequestFormField(invalidMulti)).toBe(false)
    expect(isValidRequestFormField(emptyIntegerRange)).toBe(false)
    expect(isValidRequestFormField(validIntegerRange)).toBe(true)
    expect(isValidRequestFormField(reversedDate)).toBe(false)

    const issues: ValidationIssue[] = []
    validateRequestFormDraft(
      [],
      {
        fields: [reversedText, invalidMulti, emptyIntegerRange, reversedDate],
        schemaVersion: 2,
      },
      issues,
      {
        [makeRawInputKey(emptyIntegerRange.fieldId, 'min')]: 'not-a-number',
      },
    )
    expect(issues.length).toBeGreaterThanOrEqual(4)
  })

  it('enforces the shared five-file limit: rejects >5 required file fields while allowing >5 optional configured slots with budget warning', () => {
    const fiveRequiredFiles = Array.from({ length: 5 }, (_, idx) => ({
      ...createDefaultRequestFormField('files'),
      label: `Upload ${idx + 1}`,
      required: true,
    }))
    const sixRequiredFiles = [
      ...fiveRequiredFiles,
      {
        ...createDefaultRequestFormField('files'),
        label: 'Upload 6',
        required: true,
      },
    ]

    const issues5: ValidationIssue[] = []
    validateRequestFormDraft([], { fields: fiveRequiredFiles, schemaVersion: 2 }, issues5)
    expect(issues5).toEqual([])
    expect(computeFileUploadBudget(fiveRequiredFiles).hasExcessRequiredFields).toBe(false)

    const issues6: ValidationIssue[] = []
    validateRequestFormDraft([], { fields: sixRequiredFiles, schemaVersion: 2 }, issues6)
    expect(issues6.some(i => i.pointer === '/requestFormConfig/fields/5/required')).toBe(true)
    expect(computeFileUploadBudget(sixRequiredFiles).hasExcessRequiredFields).toBe(true)

    // Two optional file fields with maxFiles 3 + 3 = 6 slots: contract-valid (0 errors), budget warns
    const twoOptionalFileFields = [
      {
        ...createDefaultRequestFormField('files'),
        required: false,
        constraints: {
          allowedContentTypes: ['image/png'] as const,
          maxFiles: 3,
          maxSizeBytes: 5_000_000,
        },
      },
      {
        ...createDefaultRequestFormField('files'),
        required: false,
        constraints: {
          allowedContentTypes: ['application/pdf'] as const,
          maxFiles: 3,
          maxSizeBytes: 5_000_000,
        },
      },
    ]
    const issuesOptional: ValidationIssue[] = []
    validateRequestFormDraft(
      [],
      { fields: twoOptionalFileFields, schemaVersion: 2 },
      issuesOptional,
    )
    expect(issuesOptional).toEqual([])
    const budget = computeFileUploadBudget(twoOptionalFileFields)
    expect(budget.configuredSlots).toBe(6)
    expect(budget.isOverConfiguredSlots).toBe(true)
    expect(budget.hasExcessRequiredFields).toBe(false)
  })

  it('maintains bidirectional Add-on link parity, rejects quote_only/stale/duplicate links, and cleans up links on delete', () => {
    const groups = structuredClone(conformance.pricingBases.authorizedRev2.addOnGroups)
    const config: ServiceRequestFormAuthoringConfig = {
      fields: structuredClone(conformance.forms.rev2.fields),
      schemaVersion: 2,
    }
    const rushAddOnId = '61000000-0000-4000-8000-000000000004'
    const quoteOnlyAddOnId = '61000000-0000-4000-8000-000000000005'
    const multiFieldId = '30000000-0000-4000-8000-000000000004'
    const printOptionId = '40000000-0000-4000-8000-000000000011'
    const sourceOptionId = '40000000-0000-4000-8000-000000000013'

    // Linking quote_only is rejected (no-op)
    const quoteOnlyAttempt = linkChoiceOptionToAddOn(groups, config, {
      addOnId: quoteOnlyAddOnId,
      fieldId: multiFieldId,
      optionId: printOptionId,
    })
    expect(quoteOnlyAttempt.requestFormConfig).toBe(config)

    // Linking client_selectable Add-on updates both sides cleanly without copying prices
    const linked = linkChoiceOptionToAddOn(groups, config, {
      addOnId: rushAddOnId,
      fieldId: multiFieldId,
      optionId: printOptionId,
    })
    const issuesAfterLink: ValidationIssue[] = []
    validateRequestFormDraft(linked.addOnGroups, linked.requestFormConfig, issuesAfterLink)
    expect(issuesAfterLink).toEqual([])
    const linkedField = linked.requestFormConfig.fields.find(f => f.fieldId === multiFieldId)
    expect(linkedField?.answerType === 'choice' && Object.keys(linkedField.options[0]!)).toEqual([
      'optionId',
      'label',
      'linkedAddOnId',
    ])

    // Moving an already-linked Add-on cleanly detaches prior choice
    const moved = linkChoiceOptionToAddOn(linked.addOnGroups, linked.requestFormConfig, {
      addOnId: rushAddOnId,
      fieldId: multiFieldId,
      moveFromExisting: true,
      optionId: sourceOptionId,
    })
    const issuesAfterMove: ValidationIssue[] = []
    validateRequestFormDraft(moved.addOnGroups, moved.requestFormConfig, issuesAfterMove)
    expect(issuesAfterMove).toEqual([])

    // Removing a choice option or field cleans up addOnGroups.linkedFormChoice
    const afterOptRemove = removeChoiceOptionWithLinkCleanup(
      moved.addOnGroups,
      moved.requestFormConfig,
      multiFieldId,
      sourceOptionId,
    )
    const issuesAfterOptRemove: ValidationIssue[] = []
    validateRequestFormDraft(
      afterOptRemove.addOnGroups,
      afterOptRemove.requestFormConfig,
      issuesAfterOptRemove,
    )
    expect(issuesAfterOptRemove).toEqual([])

    const afterFieldRemove = removeFieldWithLinkCleanup(
      afterOptRemove.addOnGroups,
      afterOptRemove.requestFormConfig,
      '30000000-0000-4000-8000-000000000003',
    )
    const issuesAfterFieldRemove: ValidationIssue[] = []
    validateRequestFormDraft(
      afterFieldRemove.addOnGroups,
      afterFieldRemove.requestFormConfig,
      issuesAfterFieldRemove,
    )
    expect(issuesAfterFieldRemove).toEqual([])

    // Stale/private link inspection detects broken link
    const staleStatus = inspectChoiceOptionLinkStatus(groups, config.fields, multiFieldId, {
      label: 'Stale',
      linkedAddOnId: quoteOnlyAddOnId,
      optionId: printOptionId,
    })
    expect(staleStatus.status).toBe('stale_or_private')
  })

  it('evaluates compatible reorder/relabel vs breaking constraints/removals using stable identities', () => {
    const baseFields = structuredClone(conformance.forms.rev2.fields)
    const reordered = reorderRequestFormFields(baseFields, 0, 1)
    // Relabel field 0 (now at index 1) and tighten constraints on number field + remove last file field
    const mutated = reordered.slice(0, -1).map(field => {
      if (field.fieldId === '30000000-0000-4000-8000-000000000001') {
        return { ...field, label: 'Nama proyek baru' }
      }
      if (
        field.fieldId === '30000000-0000-4000-8000-000000000005' &&
        field.answerType === 'number'
      ) {
        return { ...field, constraints: { integerOnly: true, max: 5, min: 1 } }
      }
      return field
    })

    const impact = evaluateRequestFormRevisionImpact(baseFields, mutated)
    expect(impact.hasChanges).toBe(true)
    expect(impact.compatible.some(item => item.kind === 'field_reordered')).toBe(true)
    expect(impact.compatible.some(item => item.kind === 'field_label_or_description_changed')).toBe(
      true,
    )
    expect(impact.breaking.some(item => item.kind === 'field_constraints_changed')).toBe(true)
    expect(impact.breaking.some(item => item.kind === 'field_removed')).toBe(true)
  })

  it('projects Client preview with linked Add-ons shown exactly once and zero internal UUIDs in positional keys', () => {
    const projection = projectRequestFormClientPreview({
      pricingBasis: conformance.pricingBases.publicRev2,
      publicDesignerName: 'Nadia Studio',
      requestFormFields: conformance.forms.rev2.fields,
      serviceIntakeOpen: true,
      serviceName: 'Poster Konser A3',
      workspaceIntakeOpen: true,
    })

    // 3 linked Add-ons in rev2 (Personal use, Commercial use, Editable source)
    expect(projection.linkedAddOnIds.size).toBe(3)
    // Standalone Add-on groups contain ONLY unlinked "Rush handling" (never repeating linked options)
    expect(projection.standaloneAddOnGroups).toHaveLength(1)
    expect(projection.standaloneAddOnGroups[0]!.options.map(o => o.label)).toEqual([
      'Rush handling',
    ])

    // Positional keys contain no UUIDs
    for (const field of projection.fields) {
      expect(field.fieldKey).toMatch(/^field-\d+$/)
      for (const opt of field.options ?? []) {
        expect(opt.optionKey).toMatch(/^opt-\d+-\d+$/)
      }
    }
  })

  it('accepts calendar years 0001 through 0099 matching Go DateOnly while rejecting invalid leap dates', () => {
    expect(isValidCalendarDate('0001-01-01')).toBe(true)
    expect(isValidCalendarDate('0099-12-31')).toBe(true)
    expect(isValidCalendarDate('0100-01-01')).toBe(true)
    expect(isValidCalendarDate('0000-01-01')).toBe(false)
    expect(isValidCalendarDate('0099-02-29')).toBe(false)
    expect(isValidCalendarDate('2027-02-29')).toBe(false)
  })

  it('compares constraints structurally independent of property order without false breaking warnings', () => {
    const baseField: RequestFormField = {
      answerType: 'number',
      constraints: { max: 10, min: 1 },
      fieldId: '30000000-0000-4000-8000-000000000005',
      label: 'Jumlah varian',
      required: false,
    }
    const reorderedKeysField: RequestFormField = {
      answerType: 'number',
      constraints: Object.assign({ min: 1 }, { max: 10 }),
      fieldId: '30000000-0000-4000-8000-000000000005',
      label: 'Jumlah varian',
      required: false,
    }

    const impact = evaluateRequestFormRevisionImpact([baseField], [reorderedKeysField])
    expect(impact.hasChanges).toBe(false)
    expect(impact.breaking).toEqual([])
    expect(impact.compatible).toEqual([])
  })

  it('records placeholder edits, required-to-optional relaxations, and unlinked choice additions as compatible changes', () => {
    const baseFields: readonly RequestFormField[] = [
      {
        answerType: 'text',
        fieldId: '30000000-0000-4000-8000-000000000011',
        label: 'Judul proyek',
        presentation: { placeholder: 'Contoh lama', textStyle: 'short_text' },
        required: true,
      },
      {
        answerType: 'choice',
        fieldId: '30000000-0000-4000-8000-000000000012',
        label: 'Format poster',
        required: false,
        selectionMode: 'single',
        options: [
          { label: 'Potret', optionId: '40000000-0000-4000-8000-000000000011' },
          { label: 'Lanskap', optionId: '40000000-0000-4000-8000-000000000012' },
        ],
      },
    ]

    expect(evaluateRequestFormRevisionImpact(baseFields, structuredClone(baseFields))).toEqual({
      breaking: [],
      compatible: [],
      hasChanges: false,
    })

    // Placeholder edit only
    const placeholderEdited = structuredClone(baseFields) as RequestFormField[]
    const firstText = placeholderEdited[0]!
    if (firstText.answerType === 'text') {
      placeholderEdited[0] = {
        ...firstText,
        presentation: { ...firstText.presentation, placeholder: 'Contoh baru' },
      }
    }
    const placeholderImpact = evaluateRequestFormRevisionImpact(baseFields, placeholderEdited)
    expect(placeholderImpact.hasChanges).toBe(true)
    expect(placeholderImpact.breaking).toEqual([])
    expect(
      placeholderImpact.compatible.some(item => item.kind === 'field_presentation_changed'),
    ).toBe(true)

    // Required -> optional relaxation only
    const relaxed = structuredClone(baseFields) as RequestFormField[]
    relaxed[0] = { ...relaxed[0]!, required: false }
    const relaxedImpact = evaluateRequestFormRevisionImpact(baseFields, relaxed)
    expect(relaxedImpact.hasChanges).toBe(true)
    expect(relaxedImpact.breaking).toEqual([])
    expect(relaxedImpact.compatible.some(item => item.kind === 'field_required_relaxed')).toBe(true)

    // Unlinked choice option addition only
    const optionAdded = structuredClone(baseFields) as RequestFormField[]
    const secondChoice = optionAdded[1]!
    if (secondChoice.answerType === 'choice') {
      optionAdded[1] = {
        ...secondChoice,
        options: [
          ...secondChoice.options,
          { label: 'Persegi', optionId: '40000000-0000-4000-8000-000000000013' },
        ],
      }
    }
    const optionImpact = evaluateRequestFormRevisionImpact(baseFields, optionAdded)
    expect(optionImpact.hasChanges).toBe(true)
    expect(optionImpact.breaking).toEqual([])
    expect(optionImpact.compatible.some(item => item.kind === 'choice_option_added')).toBe(true)
  })
})
