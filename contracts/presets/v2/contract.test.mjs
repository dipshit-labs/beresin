import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  authorizePresetAccess,
  checkSourceRevision,
  evaluateConditionalSubmission,
  remapFormAddOnLinks,
  validateFieldConditions,
  validateProposedFormImages,
} from './presets-rules.mjs'

const readJson = (path, base = import.meta.url) =>
  JSON.parse(readFileSync(new URL(path, base), 'utf8'))

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)

const messagingSchemaDir = new URL('../../messaging/v2/schemas/', import.meta.url)
for (const file of globSync('*.schema.json', { cwd: fileURLToPath(messagingSchemaDir) })) {
  const schema = readJson(file, messagingSchemaDir)
  ajv.addSchema(schema)
  ajv.addSchema(schema, `https://schemas.beresin.example/messaging/v2/schemas/${file}`)
}

const requestFormSchema = readJson('../../request-form/v2/schemas/request-form.schema.json')
const lexicalTermsSchema = readJson('../../service-authoring/v2/schemas/lexical-terms.schema.json')
const serviceAuthoringSchema = readJson(
  '../../service-authoring/v2/schemas/service-authoring.schema.json',
)
const publicStorefrontSchema = readJson(
  '../../public-storefront/v2/schemas/public-storefront.schema.json',
)
const presetsSchema = readJson('./schemas/presets.schema.json')
const conditionalProposalSchema = readJson('./schemas/conditional-form-proposal.schema.json')

ajv.addSchema(requestFormSchema)
ajv.addSchema(lexicalTermsSchema)
ajv.addSchema(serviceAuthoringSchema)
ajv.addSchema(publicStorefrontSchema)
ajv.addSchema(presetsSchema)
ajv.addSchema(conditionalProposalSchema)

const getValidator = (schema, defName) => {
  const uri = `${schema.$id}#/$defs/${defName}`
  const validate = ajv.getSchema(uri)
  assert.ok(validate, `Missing validator ${uri}`)
  return validate
}

const validatePresetRecord = getValidator(presetsSchema, 'PresetRecord')
const validatePresetFormOption = getValidator(presetsSchema, 'PresetFormOption')
const validateCopiedServiceResult = getValidator(presetsSchema, 'CopiedServiceResult')
const validateCreatePresetRequest = getValidator(presetsSchema, 'CreatePresetRequest')
const validateUpdatePresetRequest = getValidator(presetsSchema, 'UpdatePresetRequest')
const validateRemapLinksRequest = getValidator(presetsSchema, 'RemapAddOnLinksRequest')
const validateRemapLinksResult = getValidator(presetsSchema, 'RemapAddOnLinksResult')
const validateFieldCondition = getValidator(conditionalProposalSchema, 'FieldCondition')
const validateProposedFieldExt = getValidator(conditionalProposalSchema, 'ProposedFieldExtension')
const validateConditionalDecision = getValidator(
  conditionalProposalSchema,
  'ConditionalFieldDecision',
)
const validateConditionalOutcome = getValidator(
  conditionalProposalSchema,
  'ConditionalSubmissionOutcome',
)

const fixtures = readJson('./conformance-cases.json')
const { ids } = fixtures

test('accepts valid built-in and personal presets and rejects scope or kind mismatches', () => {
  for (const item of fixtures.validPresets) {
    assert.equal(
      validatePresetRecord(item.record),
      true,
      `${item.name}: ${JSON.stringify(validatePresetRecord.errors)}`,
    )
  }
  for (const item of fixtures.invalidPresets) {
    assert.equal(validatePresetRecord(item.record), false, `Expected rejection: ${item.name}`)
  }
  assert.equal(
    validateCreatePresetRequest({
      name: 'Example',
      kind: 'terms',
      payload: { fields: [], kind: 'request_form' },
    }),
    false,
  )
  assert.equal(
    validateCreatePresetRequest({
      name: 'Example',
      kind: 'request_form',
      payload: { fields: [], kind: 'request_form' },
    }),
    true,
  )
})

test('denies cross-workspace personal preset access and built-in updates', () => {
  const builtIn = fixtures.validPresets[0].record
  const personal = fixtures.validPresets[1].record

  assert.deepEqual(
    authorizePresetAccess({ actorWorkspaceId: ids.workspaceB, operation: 'read', preset: builtIn }),
    { allowed: true, code: null },
  )
  assert.deepEqual(
    authorizePresetAccess({
      actorWorkspaceId: ids.workspaceA,
      operation: 'update',
      preset: builtIn,
    }),
    { allowed: false, code: 'preset_access_denied' },
  )
  assert.deepEqual(
    authorizePresetAccess({
      actorWorkspaceId: ids.workspaceB,
      operation: 'apply',
      preset: personal,
    }),
    { allowed: false, code: 'preset_access_denied' },
  )
  assert.deepEqual(
    authorizePresetAccess({
      actorWorkspaceId: ids.workspaceA,
      operation: 'update',
      preset: personal,
    }),
    { allowed: true, code: null },
  )
  assert.deepEqual(
    authorizePresetAccess({ actorWorkspaceId: null, operation: 'read', preset: builtIn }),
    { allowed: false, code: 'unauthorized' },
  )
})

test('detects stale source revisions and rejects no-op update requests', () => {
  assert.equal(checkSourceRevision({ currentRevision: 3, expectedRevision: 3 }), null)
  assert.equal(
    checkSourceRevision({ currentRevision: 4, expectedRevision: 3 }),
    'source_revision_conflict',
  )
  assert.equal(validateUpdatePresetRequest({ expectedPresetRevision: 2 }), false)
  assert.equal(
    validateUpdatePresetRequest({ name: 'Renamed Preset', expectedPresetRevision: 2 }),
    true,
  )
})

test('preserves policy overrides, blocks auto-publish, excludes private records, and forbids copied prices', () => {
  const valid = fixtures.validCopiedServiceResult
  assert.equal(
    validateCopiedServiceResult(valid),
    true,
    JSON.stringify(validateCopiedServiceResult.errors),
  )
  assert.equal(valid.policyConfiguration.includedRevisionCount.mode, 'override')
  assert.equal(valid.policyConfiguration.privatePolicyGuidance.mode, 'override')
  assert.equal(valid.policyConfiguration.termsDocument.mode, 'inherit')

  for (const item of fixtures.invalidCopiedServiceResults) {
    const mutated = structuredClone(valid)
    if (item.mutate.published !== undefined) mutated.published = item.mutate.published
    if (item.mutate.serviceIntakeOpen !== undefined) {
      mutated.serviceIntakeOpen = item.mutate.serviceIntakeOpen
    }
    if (item.mutate.liveLinked !== undefined) {
      mutated.provenance.liveLinked = item.mutate.liveLinked
    }
    if (item.mutate.commissions !== undefined) {
      mutated.copiedPrivateRecordCounts.commissions = item.mutate.commissions
    }
    if (item.mutate.unresolvedGate) {
      mutated.publicationGate.unresolvedMappings = [
        {
          fieldId: ids.fieldUseCase,
          optionId: ids.optionCommercial,
          reason: 'no_matching_destination_addon',
          sourceAddOnId: ids.sourceAddOnCommercial,
        },
      ]
    }
    assert.equal(validateCopiedServiceResult(mutated), false, `Expected rejection: ${item.name}`)
  }
  const crossedCopyMode = structuredClone(valid)
  crossedCopyMode.provenance.copyMode = 'apply_preset'
  assert.equal(validateCopiedServiceResult(crossedCopyMode), false)

  const crossedSourceKind = structuredClone(valid)
  crossedSourceKind.provenance.source.sourceKind = 'preset'
  assert.equal(validateCopiedServiceResult(crossedSourceKind), false)

  const validPresetCopy = structuredClone(valid)
  validPresetCopy.provenance.copyMode = 'apply_preset'
  validPresetCopy.provenance.source.sourceKind = 'preset'
  assert.equal(validateCopiedServiceResult(validPresetCopy), true)

  for (const item of fixtures.invalidPresetFormOptions) {
    assert.equal(validatePresetFormOption(item.option), false, `Expected rejection: ${item.name}`)
  }
})

test('remaps Add-ons strictly by ID, handles same-label price differences, and blocks publication on unresolved links', () => {
  const fields = fixtures.validPresets[2].record.payload.fields

  // Unmapped link blocks publication and Intake.
  const unmapped = remapFormAddOnLinks({ destinationAddOns: [], fields, mappings: [] })
  assert.equal(unmapped.publicationGate.canPublish, false)
  assert.equal(unmapped.publicationGate.canOpenIntake, false)
  assert.equal(unmapped.publicationGate.blockedReason, 'unresolved_addon_mapping')
  assert.equal(
    unmapped.publicationGate.unresolvedMappings[0].reason,
    'no_matching_destination_addon',
  )

  // Mapping to missing destination Add-on stays unresolved.
  const missingDest = remapFormAddOnLinks({
    destinationAddOns: [],
    fields,
    mappings: [
      { destinationAddOnId: ids.missingDestAddOn, sourceAddOnId: ids.sourceAddOnCommercial },
    ],
  })
  assert.equal(
    missingDest.publicationGate.unresolvedMappings[0].reason,
    'destination_addon_missing',
  )

  // Mapping to quote_only destination Add-on stays unresolved.
  const quoteOnly = remapFormAddOnLinks({
    fields,
    destinationAddOns: [
      {
        addOnId: ids.destAddOnQuoteOnly,
        label: 'Commercial Use',
        visibility: 'quote_only',
      },
    ],
    mappings: [
      { destinationAddOnId: ids.destAddOnQuoteOnly, sourceAddOnId: ids.sourceAddOnCommercial },
    ],
  })
  assert.equal(
    quoteOnly.publicationGate.unresolvedMappings[0].reason,
    'destination_addon_quote_only',
  )

  // Valid remap uses destination ID even when label matches a differently priced source Add-on.
  const repaired = remapFormAddOnLinks({
    fields,
    destinationAddOns: [
      {
        addOnId: ids.destAddOnCommercial,
        label: 'Commercial Use',
        unitAmount: { amount: 400000, currency: 'IDR' },
        visibility: 'client_selectable',
      },
    ],
    mappings: [
      { destinationAddOnId: ids.destAddOnCommercial, sourceAddOnId: ids.sourceAddOnCommercial },
    ],
  })
  assert.equal(repaired.publicationGate.canPublish, true)
  assert.equal(repaired.publicationGate.canOpenIntake, true)
  assert.equal(repaired.addOnMappings[0].destinationAddOnId, ids.destAddOnCommercial)
  assert.notEqual(repaired.addOnMappings[0].destinationAddOnId, ids.sourceAddOnCommercial)

  assert.equal(
    validateRemapLinksRequest({
      expectedServiceRevision: 1,
      repairs: [
        {
          destinationAddOnId: ids.destAddOnCommercial,
          fieldId: ids.fieldUseCase,
          optionId: ids.optionCommercial,
        },
      ],
    }),
    true,
  )
  assert.equal(
    validateRemapLinksResult({
      addOnMappings: repaired.addOnMappings,
      publicationGate: repaired.publicationGate,
      serviceId: ids.destService,
      serviceRevision: 2,
    }),
    true,
  )

  // Two distinct source Add-ons cannot map to the same destination Add-on.
  const twoLinkedFields = [
    {
      answerType: 'choice',
      fieldId: ids.fieldUseCase,
      label: 'Intended usage',
      required: true,
      selectionMode: 'single',
      options: [
        {
          label: 'Commercial Use',
          linkedAddOnId: ids.sourceAddOnCommercial,
          optionId: ids.optionCommercial,
        },
        {
          label: 'Rush Delivery',
          linkedAddOnId: ids.sourceAddOnRush,
          optionId: ids.optionExtended,
        },
      ],
    },
  ]
  assert.throws(
    () =>
      remapFormAddOnLinks({
        fields: twoLinkedFields,
        destinationAddOns: [
          {
            addOnId: ids.destAddOnCommercial,
            label: 'Commercial Use',
            visibility: 'client_selectable',
          },
        ],
        mappings: [
          { destinationAddOnId: ids.destAddOnCommercial, sourceAddOnId: ids.sourceAddOnCommercial },
          { destinationAddOnId: ids.destAddOnCommercial, sourceAddOnId: ids.sourceAddOnRush },
        ],
      }),
    /invalid_addon_remap/,
  )

  // Distinct destination Add-ons remain allowed.
  const distinctMapped = remapFormAddOnLinks({
    fields: twoLinkedFields,
    destinationAddOns: [
      {
        addOnId: ids.destAddOnCommercial,
        label: 'Commercial Use',
        visibility: 'client_selectable',
      },
      {
        addOnId: ids.destAddOnQuoteOnly,
        label: 'Rush Delivery',
        visibility: 'client_selectable',
      },
    ],
    mappings: [
      { destinationAddOnId: ids.destAddOnCommercial, sourceAddOnId: ids.sourceAddOnCommercial },
      { destinationAddOnId: ids.destAddOnQuoteOnly, sourceAddOnId: ids.sourceAddOnRush },
    ],
  })
  assert.equal(distinctMapped.publicationGate.canPublish, true)

  // Unresolved mapping with open publication gate is rejected on both result schemas.
  const inconsistentCopied = structuredClone(fixtures.validCopiedServiceResult)
  inconsistentCopied.addOnMappings[0].destinationAddOnId = null
  inconsistentCopied.addOnMappings[0].status = 'unresolved'
  assert.equal(validateCopiedServiceResult(inconsistentCopied), false)
  assert.equal(
    validateRemapLinksResult({
      addOnMappings: inconsistentCopied.addOnMappings,
      publicationGate: inconsistentCopied.publicationGate,
      serviceId: ids.destService,
      serviceRevision: 2,
    }),
    false,
  )
  assert.equal(
    validateRemapLinksResult({
      addOnMappings: unmapped.addOnMappings,
      publicationGate: unmapped.publicationGate,
      serviceId: ids.destService,
      serviceRevision: 2,
    }),
    true,
  )
})

test('validates proposed bounded earlier-answer conditions and rejects forward, cyclic, script, or mismatched rules', () => {
  const { extensions, fields } = fixtures.conditionalForm
  for (const ext of extensions) {
    assert.equal(
      validateProposedFieldExt(ext),
      true,
      JSON.stringify(validateProposedFieldExt.errors),
    )
  }
  assert.deepEqual(validateFieldConditions(fields, extensions), [])

  // Forward reference rejected.
  const forwardErrors = validateFieldConditions(fields, [
    {
      fieldId: ids.fieldUseCase,
      label: 'Intended usage',
      visibleWhen: {
        clauses: [{ fieldId: ids.fieldBrandCount, op: 'gte', value: 2 }],
        logic: 'all',
      },
    },
  ])
  assert.equal(forwardErrors[0].reason, 'forward_reference')

  // Self reference rejected.
  const selfErrors = validateFieldConditions(fields, [
    {
      fieldId: ids.fieldBrandCount,
      label: 'Distribution channels',
      visibleWhen: {
        clauses: [{ fieldId: ids.fieldBrandCount, op: 'eq', value: 1 }],
        logic: 'all',
      },
    },
  ])
  assert.equal(selfErrors[0].reason, 'self_reference')

  // Unknown field and unknown option rejected.
  assert.equal(
    validateFieldConditions(fields, [
      {
        fieldId: ids.fieldBrandCount,
        label: 'Distribution channels',
        visibleWhen: {
          clauses: [{ fieldId: ids.fieldUnknown, op: 'eq', value: 1 }],
          logic: 'all',
        },
      },
    ])[0].reason,
    'unknown_trigger_field',
  )
  assert.equal(
    validateFieldConditions(fields, [
      {
        fieldId: ids.fieldBrandCount,
        label: 'Distribution channels',
        visibleWhen: {
          logic: 'all',
          clauses: [
            { fieldId: ids.fieldUseCase, op: 'option_selected', optionId: ids.optionUnknown },
          ],
        },
      },
    ])[0].reason,
    'unknown_trigger_option',
  )

  // Choice operator against text field rejected; files trigger rejected.
  assert.equal(
    validateFieldConditions(
      [fields[4], fields[5]],
      [
        {
          fieldId: ids.fieldReferenceFiles,
          label: 'Reference images',
          visibleWhen: {
            clauses: [{ fieldId: ids.fieldBrandNotes, op: 'eq', value: 1 }],
            logic: 'all',
          },
        },
      ],
    )[0].reason,
    'operator_type_mismatch',
  )

  // Crossed eq operand types rejected; matching number and date eq operands accepted.
  assert.equal(
    validateFieldConditions(fields, [
      {
        fieldId: ids.fieldLicenseTier,
        label: 'License tier',
        visibleWhen: {
          clauses: [{ fieldId: ids.fieldBrandCount, op: 'eq', value: '2027-02-01' }],
          logic: 'all',
        },
      },
    ])[0].reason,
    'operator_type_mismatch',
  )
  assert.equal(
    validateFieldConditions(fields, [
      {
        fieldId: ids.fieldBrandNotes,
        label: 'Brand notes',
        visibleWhen: {
          clauses: [{ fieldId: ids.fieldLaunchDate, op: 'eq', value: 4 }],
          logic: 'all',
        },
      },
    ])[0].reason,
    'operator_type_mismatch',
  )
  assert.equal(
    validateFieldConditions(fields, [
      {
        fieldId: ids.fieldBrandNotes,
        label: 'Brand notes',
        visibleWhen: {
          clauses: [{ fieldId: ids.fieldLaunchDate, op: 'eq', value: '2027-02-30' }],
          logic: 'all',
        },
      },
    ])[0].reason,
    'operator_type_mismatch',
  )
  assert.deepEqual(
    validateFieldConditions(fields, [
      {
        fieldId: ids.fieldLicenseTier,
        label: 'License tier',
        visibleWhen: {
          clauses: [{ fieldId: ids.fieldBrandCount, op: 'eq', value: 4 }],
          logic: 'all',
        },
      },
      {
        fieldId: ids.fieldBrandNotes,
        label: 'Brand notes',
        visibleWhen: {
          clauses: [{ fieldId: ids.fieldLaunchDate, op: 'eq', value: '2027-02-01' }],
          logic: 'all',
        },
      },
    ]),
    [],
  )

  // Arbitrary expression/script and >5 clauses rejected by schema.
  assert.equal(
    validateFieldCondition({
      clauses: [{ fieldId: ids.fieldBrandCount, op: 'eq', value: 1 }],
      expression: 'value > 1',
      logic: 'all',
    }),
    false,
  )
  assert.equal(
    validateFieldCondition({
      logic: 'all',
      clauses: Array.from({ length: 6 }, () => ({
        fieldId: ids.fieldBrandCount,
        op: 'eq',
        value: 1,
      })),
    }),
    false,
  )
})

test('evaluates conditional requiredness, transitive hiding, and forged hidden answers or Add-ons', () => {
  const { extensions, fields } = fixtures.conditionalForm

  // Commercial chosen without required dependent field -> rejected.
  const missingReq = evaluateConditionalSubmission({
    answers: [{ fieldId: ids.fieldUseCase, value: [ids.optionCommercial] }],
    extensions,
    fields,
    selectedAddOnIds: [ids.destAddOnCommercial],
  })
  assert.equal(validateConditionalOutcome(missingReq), true)
  assert.equal(missingReq.accepted, false)
  assert.deepEqual(missingReq.missingRequiredFieldIds, [ids.fieldBrandCount])

  // Commercial + channels >= 3 + extended license -> accepted, both linked Add-ons derived.
  const visibleAccepted = evaluateConditionalSubmission({
    extensions,
    fields,
    selectedAddOnIds: [ids.destAddOnCommercial, ids.sourceAddOnRush],
    answers: [
      { fieldId: ids.fieldUseCase, value: [ids.optionCommercial] },
      { fieldId: ids.fieldBrandCount, value: 4 },
      { fieldId: ids.fieldLicenseTier, value: [ids.optionExtended] },
    ],
  })
  assert.equal(validateConditionalOutcome(visibleAccepted), true)
  assert.equal(visibleAccepted.accepted, true)
  assert.deepEqual(visibleAccepted.derivedLinkedAddOnIds, [
    ids.destAddOnCommercial,
    ids.sourceAddOnRush,
  ])

  // Switching to Personal hides dependent required fields -> accepted, zero Add-on charge.
  const hiddenAllowed = evaluateConditionalSubmission({
    answers: [{ fieldId: ids.fieldUseCase, value: [ids.optionPersonal] }],
    extensions,
    fields,
    selectedAddOnIds: [],
  })
  assert.equal(validateConditionalOutcome(hiddenAllowed), true)
  assert.equal(hiddenAllowed.accepted, true)
  assert.deepEqual(hiddenAllowed.missingRequiredFieldIds, [])
  assert.deepEqual(hiddenAllowed.derivedLinkedAddOnIds, [])
  const licenseDecision = hiddenAllowed.fieldDecisions.find(d => d.fieldId === ids.fieldLicenseTier)
  assert.equal(licenseDecision.visible, false)
  assert.equal(licenseDecision.effectiveRequired, false)
  assert.equal(licenseDecision.reason, 'ancestor_hidden')

  // Forged hidden answer and forged hidden Add-on rejected explicitly.
  const forged = evaluateConditionalSubmission({
    extensions,
    fields,
    selectedAddOnIds: [ids.sourceAddOnRush],
    answers: [
      { fieldId: ids.fieldUseCase, value: [ids.optionPersonal] },
      { fieldId: ids.fieldBrandCount, value: 5 },
    ],
  })
  assert.equal(validateConditionalOutcome(forged), true)
  assert.equal(forged.accepted, false)
  assert.deepEqual(forged.rejectedHiddenAnswerFieldIds, [ids.fieldBrandCount])
  assert.deepEqual(forged.rejectedHiddenAddOnIds, [ids.sourceAddOnRush])
  assert.deepEqual(forged.derivedLinkedAddOnIds, [])
})

test('denies cross-workspace images, requires readable labels, and rejects unsafe image metadata', () => {
  const { extensions } = fixtures.conditionalForm
  assert.deepEqual(validateProposedFormImages({ actorWorkspaceId: ids.workspaceA, extensions }), [])

  // Foreign workspace image denied.
  const foreignImageErrors = validateProposedFormImages({
    actorWorkspaceId: ids.workspaceB,
    extensions,
  })
  assert.equal(foreignImageErrors.length, 2)
  assert.equal(foreignImageErrors[0].code, 'image_access_denied')
  assert.equal(foreignImageErrors[1].code, 'image_access_denied')

  // Missing readable label rejected by schema and rule.
  const blankLabelExt = structuredClone(extensions[0])
  blankLabelExt.label = '   '
  assert.equal(validateProposedFieldExt(blankLabelExt), false)
  assert.equal(
    validateProposedFormImages({ actorWorkspaceId: ids.workspaceA, extensions: [blankLabelExt] })[0]
      .code,
    'missing_accessible_label',
  )

  // Unsupported MIME type, oversized file, and http URL rejected.
  for (const patch of [
    { contentType: 'image/svg+xml' },
    { sizeBytes: 10_000_001 },
    { url: 'http://cdn.beresin.example/media/usage-guide.png' },
  ]) {
    const bad = structuredClone(extensions[0])
    Object.assign(bad.infoImage, patch)
    assert.equal(
      validateProposedFieldExt(bad),
      false,
      `Expected rejection: ${JSON.stringify(patch)}`,
    )
  }
})

test('rejects contradictory conditional decision and submission outcome payloads', () => {
  assert.equal(
    validateConditionalDecision({
      effectiveRequired: false,
      fieldId: ids.fieldBrandCount,
      reason: 'ancestor_hidden',
      visible: true,
    }),
    false,
  )
  assert.equal(
    validateConditionalDecision({
      effectiveRequired: false,
      fieldId: ids.fieldUseCase,
      reason: 'always_visible',
      visible: false,
    }),
    false,
  )
  assert.equal(
    validateConditionalDecision({
      effectiveRequired: true,
      fieldId: ids.fieldBrandCount,
      reason: 'condition_met',
      visible: true,
    }),
    true,
  )
  assert.equal(
    validateConditionalDecision({
      effectiveRequired: false,
      fieldId: ids.fieldBrandCount,
      reason: 'trigger_unanswered',
      visible: false,
    }),
    true,
  )

  const emptyOutcome = {
    accepted: true,
    derivedLinkedAddOnIds: [],
    fieldDecisions: [],
    missingRequiredFieldIds: [],
    rejectedHiddenAddOnIds: [],
    rejectedHiddenAnswerFieldIds: [],
  }
  assert.equal(validateConditionalOutcome(emptyOutcome), true)
  assert.equal(validateConditionalOutcome({ ...emptyOutcome, accepted: false }), false)
  for (const key of [
    'missingRequiredFieldIds',
    'rejectedHiddenAnswerFieldIds',
    'rejectedHiddenAddOnIds',
  ]) {
    assert.equal(
      validateConditionalOutcome({ ...emptyOutcome, [key]: [ids.fieldBrandCount] }),
      false,
      `Expected rejection when accepted is true and ${key} is non-empty`,
    )
    assert.equal(
      validateConditionalOutcome({
        ...emptyOutcome,
        [key]: [ids.fieldBrandCount],
        accepted: false,
      }),
      true,
    )
  }
})
