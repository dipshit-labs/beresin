import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import { evaluatePricing } from '../../pricing/v2/reference-pricing.mjs'
import { createLexicalTermsEvaluator } from '../../service-authoring/v2/lexical.mjs'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))
const BASE_SCHEMA_ID = 'https://schemas.beresin.example/proposal/v2/proposal.schema.json'
const FORBIDDEN_CLIENT_KEYS = new Set([
  'workspaceId',
  'effectivePolicyRef',
  'sourcePolicyRef',
  'serviceId',
  'draftRevision',
  'analysisRunId',
  'privatePolicyGuidance',
  'agentGuidance',
  'serviceAgentGuidance',
  'citations',
  'policySuggestions',
  'undocumentedConditions',
  'internalNote',
  'capacityEvidence',
  'usageRightsEvidence',
  'capacityConfirmation',
  'usageRightsConfirmation',
  'confirmations',
  'termsDocument',
])

const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))

const proposalSchema = readJson('./schemas/proposal.schema.json')
const commonSchema = readJson('../../messaging/v2/schemas/common.schema.json')
const analysisSchema = readJson('../../messaging/v2/schemas/analysis-result.schema.json')
const lexicalSchema = readJson('../../service-authoring/v2/schemas/lexical-terms.schema.json')
const serviceAuthoringSchema = readJson(
  '../../service-authoring/v2/schemas/service-authoring.schema.json',
)
const cases = readJson('./conformance-cases.json')
const pathsYaml = readFileSync(new URL('./paths.yaml', import.meta.url), 'utf8')

function addSchemaWithAlias(ajv, schema, aliasId) {
  ajv.addSchema(schema)
  if (aliasId && aliasId !== schema.$id) {
    ajv.addSchema({ ...schema, $id: aliasId })
  }
}

function createAjv() {
  const ajv = new Ajv2020({ allErrors: true, strict: false })
  addFormats(ajv)
  // Register both declared $id and relative /schemas/ URLs used by proposal.schema.json.
  addSchemaWithAlias(
    ajv,
    commonSchema,
    'https://schemas.beresin.example/messaging/v2/schemas/common.schema.json',
  )
  addSchemaWithAlias(
    ajv,
    analysisSchema,
    'https://schemas.beresin.example/messaging/v2/schemas/analysis-result.schema.json',
  )
  addSchemaWithAlias(
    ajv,
    lexicalSchema,
    'https://schemas.beresin.example/service-authoring/v2/schemas/lexical-terms.schema.json',
  )
  addSchemaWithAlias(
    ajv,
    serviceAuthoringSchema,
    'https://schemas.beresin.example/service-authoring/v2/schemas/service-authoring.schema.json',
  )
  ajv.addSchema(proposalSchema)
  return ajv
}

function loadBundledHttpV2() {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        redocly,
        'bundle',
        '--config',
        'contracts/http/redocly.yaml',
        'contracts/http/v2/openapi.yaml',
        '--ext',
        'json',
        '--component-renaming-conflicts-severity=error',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ),
  )
}

function collectKeys(value, found = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, found)
    return found
  }
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      found.add(key)
      collectKeys(nested, found)
    }
  }
  return found
}

function computeCapacityInvalidationReasons(submitted, current) {
  const reasons = []
  if (submitted.draftRevision !== current.draftRevision) reasons.push('draft_revision_changed')
  if (
    submitted.proposedStartDate !== current.proposedStartDate ||
    submitted.proposedDeliveryDate !== current.proposedDeliveryDate
  ) {
    reasons.push('proposed_dates_changed')
  }
  if (submitted.peakCount !== current.peakCount) reasons.push('peak_count_changed')
  if (!isDeepStrictEqual(submitted.busiestDates, current.busiestDates)) {
    reasons.push('busiest_dates_changed')
  }
  if (submitted.softLimit !== current.softLimit) reasons.push('soft_limit_changed')
  if (submitted.riskState !== current.riskState) reasons.push('risk_state_changed')
  return reasons
}

function computeUsageRightsInvalidationReasons(submitted, current) {
  const reasons = []
  if (submitted.draftRevision !== current.draftRevision) reasons.push('draft_revision_changed')
  if (submitted.intendedUse !== current.intendedUse) reasons.push('intended_use_changed')
  if (submitted.offeredUsageRights !== current.offeredUsageRights) {
    reasons.push('offered_usage_rights_changed')
  }
  if (submitted.usageRightsTerms !== current.usageRightsTerms) {
    reasons.push('usage_rights_terms_changed')
  }
  if (submitted.riskState !== current.riskState) reasons.push('risk_state_changed')
  return reasons
}

function buildCapacityEvidence({ draftRevision, schedule, peakCount, busiestDates, softLimit }) {
  if (schedule.kind === 'undated') return null
  let riskState = 'warnings_disabled'
  if (softLimit !== null) {
    riskState = peakCount > softLimit ? 'over_capacity' : 'within_capacity'
  }
  return {
    busiestDates: [...busiestDates],
    draftRevision,
    peakCount,
    proposedDeliveryDate: schedule.deliveryDate,
    proposedStartDate: schedule.startDate,
    riskState,
    softLimit,
  }
}

function buildUsageRightsEvidence({
  draftRevision,
  intendedUse,
  offeredUsageRights,
  usageRightsTerms,
  differsFromIntendedUse,
}) {
  if (intendedUse === null) {
    return {
      differsFromIntendedUse: false,
      draftRevision,
      intendedUse: null,
      offeredUsageRights,
      riskState: 'intended_use_unspecified',
      usageRightsTerms,
    }
  }
  return {
    differsFromIntendedUse,
    draftRevision,
    intendedUse,
    offeredUsageRights,
    riskState: differsFromIntendedUse ? 'differs_from_intended_use' : 'matches_intended_use',
    usageRightsTerms,
  }
}

function buildProposalDiff(fromVersion, toVersion) {
  return {
    scopeChanged: fromVersion.offerTerms.scope !== toVersion.offerTerms.scope,
    deliverablesChanged: !isDeepStrictEqual(
      fromVersion.offerTerms.deliverables,
      toVersion.offerTerms.deliverables,
    ),
    includedRevisionCountChanged:
      fromVersion.offerTerms.includedRevisionCount !== toVersion.offerTerms.includedRevisionCount,
    lineItemDetailVisibilityChanged:
      fromVersion.offerTerms.lineItemDetailVisibility !==
      toVersion.offerTerms.lineItemDetailVisibility,
    milestonesChanged: !isDeepStrictEqual(
      fromVersion.offerTerms.milestones,
      toVersion.offerTerms.milestones,
    ),
    priceChanged:
      !isDeepStrictEqual(
        fromVersion.pricingSnapshot.totalAmount,
        toVersion.pricingSnapshot.totalAmount,
      ) ||
      !isDeepStrictEqual(
        fromVersion.offerTerms.extraRevisionPrice,
        toVersion.offerTerms.extraRevisionPrice,
      ),
    scheduleChanged: !isDeepStrictEqual(
      fromVersion.offerTerms.schedule,
      toVersion.offerTerms.schedule,
    ),
    serviceRevisionChanged:
      fromVersion.termsBasis.serviceRevision !== toVersion.termsBasis.serviceRevision,
    termsChanged:
      fromVersion.termsSnapshot.resolvedTerms.renderedPlainText !==
        toVersion.termsSnapshot.resolvedTerms.renderedPlainText ||
      !isDeepStrictEqual(
        fromVersion.termsSnapshot.resolvedTerms.root,
        toVersion.termsSnapshot.resolvedTerms.root,
      ),
    usageRightsChanged:
      fromVersion.offerTerms.offeredUsageRights !== toVersion.offerTerms.offeredUsageRights ||
      fromVersion.offerTerms.usageRightsTerms !== toVersion.offerTerms.usageRightsTerms,
  }
}

function createReferenceProposalService(initialState) {
  const lexicalAjv = createAjv()
  const validateLexicalDoc = lexicalAjv.getSchema(
    'https://schemas.beresin.example/service-authoring/v2/lexical-terms.schema.json#/$defs/LexicalTermsDocument',
  )
  const lexical = createLexicalTermsEvaluator({
    lexicalTermsSchema: lexicalSchema,
    validateLexicalDoc,
    problem: (status, code, pointer, detail) => ({ code, detail, pointer, status }),
  })
  const state = structuredClone(initialState)

  function requireCompleteTerms(draft) {
    if (
      draft.scope === null ||
      draft.deliverables.length === 0 ||
      draft.milestones.length === 0 ||
      draft.includedRevisionCount === null ||
      draft.offeredUsageRights === null
    ) {
      return { code: 'incomplete_draft_terms', status: 422 }
    }
    if (draft.schedule.kind === 'dated') {
      if (!draft.schedule.startDate || !draft.schedule.deliveryDate) {
        return { code: 'incomplete_draft_terms', status: 422 }
      }
      if (draft.schedule.deliveryDate < draft.schedule.startDate) {
        return { code: 'invalid_date_range', status: 422 }
      }
    }
    if (
      draft.currency !== state.serviceBasis.basePrice.currency ||
      (draft.extraRevisionPrice !== null &&
        draft.extraRevisionPrice.currency !== state.serviceBasis.basePrice.currency)
    ) {
      return { code: 'currency_mismatch', status: 422 }
    }
    return null
  }

  function computeDraftPreview(draft, nowIso) {
    const pricing = evaluatePricing({
      basis: state.serviceBasis,
      boundServiceRevision: state.serviceBasis.serviceRevision,
      calculationId: state.nextQuoteRefId,
      commissionId: state.commissionId,
      currentCatalogRevision: state.serviceBasis.serviceRevision,
      customItems: draft.customItems,
      path: 'authorized_quote',
      policySuggestions: state.policySuggestions ?? [],
      request: {
        answers: [],
        selections: draft.addOnSelections,
        serviceRevision: state.serviceBasis.serviceRevision,
      },
    })
    if (!pricing.ok) {
      return { error: { code: pricing.problem.code, status: pricing.status } }
    }
    const q = pricing.result

    const termsDoc = draft.termsDocument ?? state.defaultTermsDocument
    const termsErr = lexical.validateLexicalDocument(termsDoc)
    if (termsErr) return { error: termsErr }

    const resolved = lexical.resolveLexicalDocument(termsDoc, {
      serviceRevision: state.serviceBasis.serviceRevision,
      sourcePolicyRef: state.serviceBasis.effectivePolicyRef,
      source: {
        baseEstimatedTurnaroundWorkingDays: state.serviceBasis.baseEstimatedTurnaroundWorkingDays,
        basePrice: state.serviceBasis.basePrice,
        includedRevisionCount: draft.includedRevisionCount,
        publicDesignerName: 'Sora Studio',
        serviceName: 'Sora Brand Kit',
      },
    })
    if (resolved.error) return { error: resolved.error }
    const resolvedOwner = resolved.value
    const { sourcePolicyRef: _omitSourcePolicyRef, ...resolvedPublic } = resolvedOwner
    const capacityEvidence = buildCapacityEvidence({
      busiestDates: state.capacity.busiestDates,
      draftRevision: state.draft.draftRevision,
      peakCount: state.capacity.peakCount,
      schedule: draft.schedule,
      softLimit: state.capacity.softLimit,
    })
    const usageRightsEvidence = buildUsageRightsEvidence({
      draftRevision: state.draft.draftRevision,
      intendedUse: state.intendedUse,
      offeredUsageRights: draft.offeredUsageRights,
      usageRightsTerms: draft.usageRightsTerms,
      differsFromIntendedUse:
        state.intendedUse !== null &&
        draft.offeredUsageRights.trim().toLowerCase() !== state.intendedUse.trim().toLowerCase(),
    })

    const usageRightsDisclosure = {
      differsFromIntendedUse: usageRightsEvidence.differsFromIntendedUse,
      intendedUse: usageRightsEvidence.intendedUse,
      offeredUsageRights: draft.offeredUsageRights,
      requiresSeparateClientCheckbox: false,
      clientNotice: usageRightsEvidence.differsFromIntendedUse
        ? `This offer grants ${draft.offeredUsageRights}, which differs from your stated Intended Use.`
        : null,
    }

    const schedule =
      draft.schedule.kind === 'dated'
        ? {
            deliveryDate: draft.schedule.deliveryDate,
            estimatedTurnaroundWorkingDays: q.estimatedTurnaroundWorkingDays,
            kind: 'dated',
            startDate: draft.schedule.startDate,
          }
        : {
            dateFlexibility: draft.schedule.dateFlexibility ?? null,
            estimatedTurnaroundWorkingDays: q.estimatedTurnaroundWorkingDays,
            kind: 'undated',
          }

    const pricingSnapshot = {
      additionalWorkingDays: q.additionalWorkingDays,
      addOnLines: q.addOnLines,
      addOnsSubtotal: q.addOnsSubtotal,
      baseEstimatedTurnaroundWorkingDays: q.baseEstimatedTurnaroundWorkingDays,
      basePrice: q.basePrice,
      customItems: q.customItems,
      customItemsSubtotal: q.customItemsSubtotal,
      estimatedTurnaroundWorkingDays: q.estimatedTurnaroundWorkingDays,
      pricingBasis: q.pricingBasis,
      totalAmount: q.totalAmount,
    }

    const offerTerms = {
      deliverables: structuredClone(draft.deliverables),
      extraRevisionPrice: structuredClone(draft.extraRevisionPrice),
      includedRevisionCount: draft.includedRevisionCount,
      lineItemDetailVisibility: draft.lineItemDetailVisibility,
      milestones: structuredClone(draft.milestones),
      offeredUsageRights: draft.offeredUsageRights,
      schedule,
      scope: draft.scope,
      usageRightsDisclosure,
      usageRightsTerms: draft.usageRightsTerms,
      validityHours: draft.validityHours,
    }

    const visibleLineItems = [
      ...q.addOnLines.map(line => ({
        additionalWorkingDays: line.additionalWorkingDays,
        kind: 'add_on',
        label: line.label,
        lineAmount: structuredClone(line.lineAmount),
        quantity: line.quantity,
      })),
      ...q.customItems.map(line => ({
        additionalWorkingDays: line.additionalWorkingDays,
        kind: 'custom_item',
        label: line.label,
        lineAmount: structuredClone(line.lineAmount),
        quantity: line.quantity,
      })),
    ]

    const clientPreview = {
      lineItemDetailVisibility: draft.lineItemDetailVisibility,
      offeredTotal: structuredClone(q.totalAmount),
      ...(draft.lineItemDetailVisibility === 'itemized' ? { visibleLineItems } : {}),
      offerTerms: structuredClone(offerTerms),
      resolvedTerms: resolvedPublic,
    }

    const hasActiveHold =
      state.activeHold?.status === 'Active' &&
      Date.parse(nowIso) < Date.parse(state.activeHold.expiresAt)
    let holdEffect = 'no_hold'
    if (schedule.kind === 'dated') {
      holdEffect = hasActiveHold ? 'replace_active_hold' : 'create_tentative_hold'
    } else if (hasActiveHold) {
      holdEffect = 'release_active_hold'
    }

    return {
      capacityEvidence,
      clientPreview,
      holdEffect,
      offerTerms,
      pricingSnapshot,
      resolvedOwner,
      resolvedPublic,
      usageRightsEvidence,
    }
  }

  function expireOverdue(nowIso) {
    for (const version of state.versions) {
      if (version.status === 'Valid' && Date.parse(nowIso) >= Date.parse(version.expiresAt)) {
        version.status = 'Expired'
        version.actionable = false
        version.clientProjection.status = 'Expired'
        version.clientProjection.actionable = false
        if (version.hold && version.hold.status === 'Active') {
          version.hold.status = 'Released'
          if (state.activeHold?.holdId === version.hold.holdId) state.activeHold = null
        }
      }
    }
  }

  function confirmationProblem(code, title, computed, extra = {}) {
    return {
      status: 409,
      body: {
        type: `https://beresin.example/problems/${code.replaceAll('_', '-')}`,
        capacityEvidence: computed.capacityEvidence,
        code,
        status: 409,
        title,
        usageRightsEvidence: computed.usageRightsEvidence,
        ...extra,
      },
    }
  }

  function checkCapacityGate(req, computed) {
    const required = computed.capacityEvidence?.riskState === 'over_capacity'
    if (required && !req.capacityConfirmation) {
      return confirmationProblem(
        'capacity_confirmation_required',
        'Over-capacity confirmation required',
        computed,
      )
    }
    if (!req.capacityConfirmation || !computed.capacityEvidence) return null
    const reasons = computeCapacityInvalidationReasons(
      req.capacityConfirmation.evidence,
      computed.capacityEvidence,
    )
    if (reasons.length === 0) return null
    return confirmationProblem(
      'capacity_confirmation_invalidated',
      'Over-capacity confirmation invalidated',
      computed,
      { capacityInvalidationReasons: reasons },
    )
  }

  function checkUsageRightsGate(req, computed) {
    const required = computed.usageRightsEvidence.riskState === 'differs_from_intended_use'
    if (required && !req.usageRightsConfirmation) {
      return confirmationProblem(
        'usage_rights_confirmation_required',
        'Usage Rights confirmation required',
        computed,
      )
    }
    if (!req.usageRightsConfirmation) return null
    const reasons = computeUsageRightsInvalidationReasons(
      req.usageRightsConfirmation.evidence,
      computed.usageRightsEvidence,
    )
    if (reasons.length === 0) return null
    return confirmationProblem(
      'usage_rights_confirmation_invalidated',
      'Usage Rights confirmation invalidated',
      computed,
      { usageRightsInvalidationReasons: reasons },
    )
  }

  function supersedeAndUpdateHold(versionId, holdId, schedule, expiresAt) {
    for (const existing of state.versions) {
      if (existing.status !== 'Valid') continue
      existing.status = 'Superseded'
      existing.actionable = false
      existing.supersededByVersionId = versionId
      existing.clientProjection.status = 'Superseded'
      existing.clientProjection.actionable = false
      existing.clientProjection.supersededByVersionId = versionId
      if (existing.hold && existing.hold.status === 'Active') {
        existing.hold.status = 'Released'
      }
    }
    if (schedule.kind !== 'dated') {
      state.activeHold = null
      return null
    }
    const hold = {
      deliveryDate: schedule.deliveryDate,
      expiresAt,
      holdId,
      proposalVersionId: versionId,
      startDate: schedule.startDate,
      status: 'Active',
    }
    state.activeHold = structuredClone(hold)
    return hold
  }

  function resolveCapacityGate(computed, capRequired) {
    if (computed.capacityEvidence === null) return 'not_applicable'
    if (computed.capacityEvidence.riskState === 'warnings_disabled') return 'warnings_disabled'
    return capRequired ? 'confirmed' : 'not_required'
  }

  return {
    state,
    compare(callerWorkspaceId, fromId, toId, nowIso) {
      if (callerWorkspaceId !== state.workspaceId) return { code: 'not_found', status: 404 }
      expireOverdue(nowIso)
      const fromVersion = state.versions.find(
        v => v.proposalVersionRef.proposalVersionId === fromId,
      )
      const toVersion = state.versions.find(v => v.proposalVersionRef.proposalVersionId === toId)
      if (!fromVersion || !toVersion) return { code: 'not_found', status: 404 }
      return {
        status: 200,
        body: {
          commissionId: state.commissionId,
          diff: buildProposalDiff(fromVersion, toVersion),
          fromVersion: structuredClone(fromVersion),
          toVersion: structuredClone(toVersion),
        },
      }
    },
    getVersion(callerWorkspaceId, proposalVersionId, nowIso) {
      if (callerWorkspaceId !== state.workspaceId) return { code: 'not_found', status: 404 }
      expireOverdue(nowIso)
      const version = state.versions.find(
        v => v.proposalVersionRef.proposalVersionId === proposalVersionId,
      )
      if (!version) return { code: 'not_found', status: 404 }
      return { body: structuredClone(version), status: 200 }
    },
    preview(callerWorkspaceId, req, nowIso) {
      if (callerWorkspaceId !== state.workspaceId) return { code: 'not_found', status: 404 }
      if (!state.draft) return { code: 'not_found', status: 404 }
      if (req.draftRevision !== state.draft.draftRevision) {
        return {
          status: 409,
          body: {
            type: 'https://beresin.example/problems/stale-draft',
            code: 'stale_draft',
            currentDraft: structuredClone(state.draft),
            status: 409,
            title: 'Draft revision is stale',
          },
        }
      }
      if (req.expectedServiceRevision !== state.serviceBasis.serviceRevision) {
        return { code: 'service_revision_mismatch', status: 409 }
      }
      const err = requireCompleteTerms(state.draft.draft)
      if (err) return err
      const computed = computeDraftPreview(state.draft.draft, nowIso)
      if (computed.error) return computed.error
      return {
        status: 200,
        body: {
          clientPreview: computed.clientPreview,
          commissionId: state.commissionId,
          commitment: 'preview_not_offer',
          holdEffect: computed.holdEffect,
          holdMutated: false,
          newerServiceRevisionAvailable: state.newerServiceRevisionAvailable,
          offerTerms: computed.offerTerms,
          previewedAt: nowIso,
          pricingSnapshot: computed.pricingSnapshot,
          proposalMutated: false,
          resolvedTerms: computed.resolvedOwner,
          confirmationGates: {
            capacityEvidence: computed.capacityEvidence,
            capacityRequired: computed.capacityEvidence?.riskState === 'over_capacity',
            usageRightsEvidence: computed.usageRightsEvidence,
            usageRightsRequired:
              computed.usageRightsEvidence.riskState === 'differs_from_intended_use',
          },
          draftBasis: {
            commissionId: state.commissionId,
            draftRevision: state.draft.draftRevision,
          },
          termsBasis: {
            effectivePolicyRef: structuredClone(state.serviceBasis.effectivePolicyRef),
            quoteRef: { id: state.nextQuoteRefId, kind: 'QuoteCalculation' },
            scheduleRef: { id: state.nextScheduleRefId, kind: 'ScheduleCalculation' },
            serviceId: state.serviceBasis.serviceId,
            serviceRevision: state.serviceBasis.serviceRevision,
          },
        },
      }
    },
    saveDraft(callerWorkspaceId, req, nowIso) {
      if (callerWorkspaceId !== state.workspaceId) return { code: 'not_found', status: 404 }
      const liveRev = state.draft?.draftRevision ?? 0
      if (req.expectedDraftRevision !== liveRev) {
        return {
          status: 409,
          body: {
            type: 'https://beresin.example/problems/stale-draft',
            code: 'stale_draft',
            currentDraft: state.draft ? structuredClone(state.draft) : null,
            status: 409,
            title: 'Draft revision is stale',
          },
        }
      }
      state.draft = {
        commissionId: state.commissionId,
        draft: structuredClone(req.draft),
        draftRevision: liveRev + 1,
        lastSaveKind: req.saveKind,
        newerServiceRevisionAvailable: state.newerServiceRevisionAvailable,
        savedAt: nowIso,
        updatedAt: nowIso,
        workspaceId: state.workspaceId,
        serviceBasis: {
          effectivePolicyRef: structuredClone(state.serviceBasis.effectivePolicyRef),
          serviceId: state.serviceBasis.serviceId,
          serviceRevision: state.serviceBasis.serviceRevision,
        },
      }
      return { body: structuredClone(state.draft), status: liveRev === 0 ? 201 : 200 }
    },
    send(callerWorkspaceId, req, nowIso, versionId, holdId) {
      if (callerWorkspaceId !== state.workspaceId) return { code: 'not_found', status: 404 }
      expireOverdue(nowIso)
      if (!state.draft) return { code: 'not_found', status: 404 }
      if (req.draftRevision !== state.draft.draftRevision) {
        return {
          status: 409,
          body: {
            type: 'https://beresin.example/problems/stale-draft',
            code: 'stale_draft',
            currentDraft: structuredClone(state.draft),
            status: 409,
            title: 'Draft revision is stale',
          },
        }
      }
      if (req.expectedServiceRevision !== state.serviceBasis.serviceRevision) {
        return { code: 'service_revision_mismatch', status: 409 }
      }
      const err = requireCompleteTerms(state.draft.draft)
      if (err) return err

      const computed = computeDraftPreview(state.draft.draft, nowIso)
      if (computed.error) return computed.error
      const capRequired = computed.capacityEvidence?.riskState === 'over_capacity'
      const rightsRequired = computed.usageRightsEvidence.riskState === 'differs_from_intended_use'
      const gateErr = checkCapacityGate(req, computed) ?? checkUsageRightsGate(req, computed)
      if (gateErr) return gateErr

      const expiresAt = new Date(
        Date.parse(nowIso) + state.draft.draft.validityHours * 3_600_000,
      ).toISOString()
      const hold = supersedeAndUpdateHold(
        versionId,
        holdId,
        computed.offerTerms.schedule,
        expiresAt,
      )

      const versionNumber = state.versions.length + 1
      const ref = {
        commissionId: state.commissionId,
        kind: 'ProposalVersion',
        proposalId: state.proposalId,
        proposalVersionId: versionId,
        version: versionNumber,
      }
      const clientProjection = {
        actionable: true,
        expiresAt,
        lineItemDetailVisibility: computed.offerTerms.lineItemDetailVisibility,
        offeredTotal: structuredClone(computed.pricingSnapshot.totalAmount),
        offerTerms: structuredClone(computed.offerTerms),
        proposalVersionRef: ref,
        resolvedTerms: computed.resolvedPublic,
        sentAt: nowIso,
        status: 'Valid',
        ...(computed.clientPreview.visibleLineItems
          ? { visibleLineItems: structuredClone(computed.clientPreview.visibleLineItems) }
          : {}),
      }
      const capacityGate = resolveCapacityGate(computed, capRequired)

      const versionRecord = {
        actionable: true,
        clientProjection,
        expiresAt,
        hold,
        offerTerms: computed.offerTerms,
        pricingSnapshot: computed.pricingSnapshot,
        proposalVersionRef: ref,
        sentAt: nowIso,
        sourceDraftRevision: state.draft.draftRevision,
        status: 'Valid',
        workspaceId: state.workspaceId,
        confirmations: {
          capacity: { evidence: computed.capacityEvidence, gate: capacityGate },
          usageRights: {
            evidence: computed.usageRightsEvidence,
            gate: rightsRequired ? 'confirmed' : 'not_required',
          },
        },
        termsBasis: {
          effectivePolicyRef: structuredClone(state.serviceBasis.effectivePolicyRef),
          quoteRef: { id: state.nextQuoteRefId, kind: 'QuoteCalculation' },
          scheduleRef: { id: state.nextScheduleRefId, kind: 'ScheduleCalculation' },
          serviceId: state.serviceBasis.serviceId,
          serviceRevision: state.serviceBasis.serviceRevision,
        },
        termsSnapshot: {
          commissionId: state.commissionId,
          effectivePolicyRef: structuredClone(state.serviceBasis.effectivePolicyRef),
          frozenAt: nowIso,
          includedRevisionCount: computed.offerTerms.includedRevisionCount,
          offeredTotal: structuredClone(computed.pricingSnapshot.totalAmount),
          offeredUsageRights: computed.offerTerms.offeredUsageRights,
          proposalVersionId: versionId,
          resolvedTerms: computed.resolvedOwner,
          serviceId: state.serviceBasis.serviceId,
          serviceRevision: state.serviceBasis.serviceRevision,
          baseEstimatedTurnaroundWorkingDays:
            computed.pricingSnapshot.baseEstimatedTurnaroundWorkingDays,
          totalEstimatedTurnaroundWorkingDays:
            computed.pricingSnapshot.estimatedTurnaroundWorkingDays,
        },
      }
      state.versions.push(versionRecord)
      return { body: structuredClone(versionRecord), status: 201 }
    },
  }
}

function makeBaseState() {
  const { ids, servicePricingBasis, lexicalTerms } = cases.fixtures
  return {
    activeHold: null,
    commissionId: ids.commissionId,
    defaultTermsDocument: structuredClone(lexicalTerms),
    draft: null,
    intendedUse: 'Commercial social media and paid ads',
    newerServiceRevisionAvailable: false,
    nextQuoteRefId: ids.quoteRefId,
    nextScheduleRefId: ids.scheduleRefId,
    policySuggestions: [],
    proposalId: ids.proposalId,
    serviceBasis: structuredClone(servicePricingBasis),
    versions: [],
    workspaceId: ids.workspaceId,
    capacity: {
      busiestDates: ['2027-02-04'],
      peakCount: 3,
      softLimit: 2,
    },
  }
}

test('proposal v2 schema validates all valid and rejects all invalid conformance cases', () => {
  const ajv = createAjv()
  for (const entry of cases.validSchemas) {
    const validate = ajv.getSchema(`${BASE_SCHEMA_ID}#/$defs/${entry.def}`)
    assert.ok(validate, `missing schema def ${entry.def}`)
    assert.equal(validate(entry.payload), true, `${entry.name}: ${JSON.stringify(validate.errors)}`)
  }
  for (const entry of cases.invalidSchemas) {
    const validate = ajv.getSchema(`${BASE_SCHEMA_ID}#/$defs/${entry.def}`)
    assert.ok(validate, `missing schema def ${entry.def}`)
    assert.equal(validate(entry.payload), false, `expected rejection for: ${entry.name}`)
  }
})

test('mirrored pricing and scheduling definitions match bundled http/v2 OpenAPI schemas', () => {
  const bundle = loadBundledHttpV2()
  const httpSchemas = bundle.components.schemas
  const mirroredNames = [
    'PositiveQuantity',
    'PositiveCount',
    'BaseTurnaroundWorkingDays',
    'BasisPoints',
    'AddOnVisibility',
    'PricingCalculationPolicy',
    'CapacityRiskState',
  ]
  for (const name of mirroredNames) {
    assert.ok(httpSchemas[name], `http/v2 missing ${name}`)
    assert.deepEqual(
      proposalSchema.$defs[name],
      httpSchemas[name],
      `mirrored schema drift for ${name}`,
    )
  }
  assert.deepEqual(
    proposalSchema.$defs.CapacityInvalidationReason.enum,
    httpSchemas.ConfirmationInvalidationReason.enum,
    'CapacityInvalidationReason enum drift',
  )
  assert.deepEqual(
    proposalSchema.$defs.SendConfirmationEvidence.required,
    httpSchemas.SendConfirmationEvidence.required,
    'SendConfirmationEvidence required keys drift',
  )
  assert.equal(
    httpSchemas.CapacitySoftLimit.oneOf[0].maximum,
    proposalSchema.$defs.CapacitySoftLimit.oneOf[0].maximum,
  )
  assert.deepEqual(
    proposalSchema.$defs.ProposalHoldStatus.enum,
    httpSchemas.HoldStatus.enum,
    'ProposalHoldStatus enum drift vs http/v2 HoldStatus',
  )
})

test('modular OpenAPI paths.yaml defines the 7 owner ops and excludes Client decisions and send-check', () => {
  const expectedOps = [
    'getCommissionDraft',
    'saveCommissionDraft',
    'previewProposalSend',
    'listProposalVersions',
    'sendProposalVersion',
    'compareProposalVersions',
    'getProposalVersion',
  ]
  for (const op of expectedOps) {
    assert.match(pathsYaml, new RegExp(`operationId: ${op}\\b`))
  }
  assert.doesNotMatch(pathsYaml, /operationId: checkProposalSendCapacity/)
  assert.doesNotMatch(pathsYaml, /\/accept\b|\/decline\b|\/request-changes\b/)
  assert.match(pathsYaml, /Cache-Control:/)
  assert.match(pathsYaml, /accountSession: \[\]/)
})

test('autosave, stale recovery, foreign isolation, and zero-inference manual send', () => {
  const ajv = createAjv()
  const service = createReferenceProposalService(makeBaseState())
  const { ids } = cases.fixtures

  // Foreign workspace isolated.
  assert.equal(
    service.saveDraft(
      '22222222-2222-4222-8222-222222222299',
      cases.validSchemas[0].payload,
      '2027-01-10T08:00:00Z',
    ).status,
    404,
  )

  // Initial create at revision 1 allows incomplete fields.
  const first = service.saveDraft(
    ids.workspaceId,
    cases.validSchemas[0].payload,
    '2027-01-10T08:00:00Z',
  )
  assert.equal(first.status, 201)
  assert.equal(first.body.draftRevision, 1)
  assert.equal(ajv.getSchema(`${BASE_SCHEMA_ID}#/$defs/OwnerCommissionDraft`)(first.body), true)

  // Conflicting save with stale expectedDraftRevision: 0 returns currentDraft without overwrite.
  const conflict = service.saveDraft(
    ids.workspaceId,
    cases.validSchemas[0].payload,
    '2027-01-10T08:01:00Z',
  )
  assert.equal(conflict.status, 409)
  assert.equal(conflict.body.code, 'stale_draft')
  assert.equal(conflict.body.currentDraft.draftRevision, 1)
  assert.equal(
    ajv.getSchema(`${BASE_SCHEMA_ID}#/$defs/StaleDraftConflictProblem`)(conflict.body),
    true,
  )
})

test('pricing half-up rounding, feeAdjustsDates false, independent confirmations, invalidation, immutability, privacy, and single Hold lifecycle', () => {
  const ajv = createAjv()
  const { ids } = cases.fixtures
  const service = createReferenceProposalService(makeBaseState())

  // Save complete draft (no analysis run needed).
  const saved = service.saveDraft(
    ids.workspaceId,
    {
      ...cases.validSchemas[1].payload,
      expectedDraftRevision: 0,
    },
    '2027-01-10T09:00:00Z',
  )
  assert.equal(saved.status, 201)

  // Read-only preview computes half-up per-unit rounding: floor((50005*1000+5000)/10000) = 5001 * 2 = 10002;
  // custom item = 15000; total = 50005 + 10002 + 15000 = 75007. Turnaround = 5 + 0 + 2 = 7 (fee never shortens dates).
  const preview = service.preview(
    ids.workspaceId,
    { draftRevision: 1, expectedServiceRevision: 2 },
    '2027-01-10T09:05:00Z',
  )
  assert.equal(preview.status, 200)
  assert.equal(
    ajv.getSchema(`${BASE_SCHEMA_ID}#/$defs/ProposalSendPreviewResult`)(preview.body),
    true,
    JSON.stringify(ajv.errors),
  )
  assert.equal(preview.body.commitment, 'preview_not_offer')
  assert.equal(preview.body.proposalMutated, false)
  assert.equal(preview.body.holdMutated, false)
  assert.equal(preview.body.pricingSnapshot.totalAmount.amount, 75007)
  assert.equal(preview.body.pricingSnapshot.addOnsSubtotal.amount, 10002)
  assert.equal(preview.body.pricingSnapshot.estimatedTurnaroundWorkingDays, 7)
  assert.equal(
    preview.body.resolvedTerms.resolvedFieldValues.estimatedTurnaroundWorkingDays,
    '5 Working Days',
  )
  assert.equal(preview.body.confirmationGates.capacityRequired, true)
  assert.equal(preview.body.confirmationGates.usageRightsRequired, true)
  assert.equal(service.state.versions.length, 0)
  assert.equal(service.state.activeHold, null)

  // Missing both confirmations -> 409 capacity_confirmation_required carrying both current evidences.
  const missCap = service.send(
    ids.workspaceId,
    { confirmSend: true, draftRevision: 1, expectedServiceRevision: 2 },
    '2027-01-10T09:10:00Z',
    ids.proposalVersion1Id,
    ids.hold1Id,
  )
  assert.equal(missCap.status, 409)
  assert.equal(missCap.body.code, 'capacity_confirmation_required')
  assert.equal(missCap.body.usageRightsEvidence.riskState, 'differs_from_intended_use')
  assert.equal(
    ajv.getSchema(`${BASE_SCHEMA_ID}#/$defs/ProposalSendConfirmationProblem`)(missCap.body),
    true,
  )

  // Confirming Capacity alone NEVER satisfies Usage Rights mismatch.
  const onlyCap = service.send(
    ids.workspaceId,
    {
      confirmSend: true,
      draftRevision: 1,
      expectedServiceRevision: 2,
      capacityConfirmation: {
        confirmedOverCapacity: true,
        evidence: preview.body.confirmationGates.capacityEvidence,
      },
    },
    '2027-01-10T09:11:00Z',
    ids.proposalVersion1Id,
    ids.hold1Id,
  )
  assert.equal(onlyCap.status, 409)
  assert.equal(onlyCap.body.code, 'usage_rights_confirmation_required')
  assert.equal(service.state.versions.length, 0)

  // Changed Capacity risk after preview -> 409 capacity_confirmation_invalidated with exact reasons.
  service.state.capacity.peakCount = 4
  const staleCap = service.send(
    ids.workspaceId,
    {
      confirmSend: true,
      draftRevision: 1,
      expectedServiceRevision: 2,
      capacityConfirmation: {
        confirmedOverCapacity: true,
        evidence: preview.body.confirmationGates.capacityEvidence,
      },
      usageRightsConfirmation: {
        confirmedRightsDifference: true,
        evidence: preview.body.confirmationGates.usageRightsEvidence,
      },
    },
    '2027-01-10T09:12:00Z',
    ids.proposalVersion1Id,
    ids.hold1Id,
  )
  assert.equal(staleCap.status, 409)
  assert.equal(staleCap.body.code, 'capacity_confirmation_invalidated')
  assert.deepEqual(staleCap.body.capacityInvalidationReasons, ['peak_count_changed'])

  // Equality with soft limit (2 === 2) recovers capacity without over-capacity confirmation;
  // usage rights confirmation is still independently required.
  service.state.capacity.peakCount = 2
  const v1 = service.send(
    ids.workspaceId,
    {
      confirmSend: true,
      draftRevision: 1,
      expectedServiceRevision: 2,
      usageRightsConfirmation: {
        confirmedRightsDifference: true,
        evidence: preview.body.confirmationGates.usageRightsEvidence,
      },
    },
    '2027-01-10T09:15:00Z',
    ids.proposalVersion1Id,
    ids.hold1Id,
  )
  assert.equal(v1.status, 201)
  assert.equal(
    ajv.getSchema(`${BASE_SCHEMA_ID}#/$defs/OwnerProposalVersion`)(v1.body),
    true,
    JSON.stringify(ajv.errors),
  )
  assert.equal(v1.body.confirmations.capacity.gate, 'not_required')
  assert.equal(v1.body.confirmations.usageRights.gate, 'confirmed')
  assert.equal(v1.body.hold.status, 'Active')
  assert.equal(service.state.activeHold.holdId, ids.hold1Id)

  // Client projection leaks zero forbidden internal keys.
  const clientKeys = collectKeys(v1.body.clientProjection)
  for (const forbidden of FORBIDDEN_CLIENT_KEYS) {
    assert.equal(clientKeys.has(forbidden), false, `Client projection leaked ${forbidden}`)
  }
  assert.equal('serviceRevision' in v1.body.clientProjection, false)
  assert.equal('serviceRevision' in v1.body.offerTerms, false)
  assert.equal(v1.body.offerTerms.usageRightsDisclosure.requiresSeparateClientCheckbox, false)

  // Editing Draft to an undated offer with matching rights and total_only visibility never mutates v1.
  const saved2 = service.saveDraft(
    ids.workspaceId,
    {
      expectedDraftRevision: 1,
      saveKind: 'manual',
      draft: {
        ...saved.body.draft,
        addOnSelections: [],
        customItems: [],
        lineItemDetailVisibility: 'total_only',
        offeredUsageRights: 'Commercial social media and paid ads',
        schedule: { dateFlexibility: 'Q1 2027', kind: 'undated' },
      },
    },
    '2027-01-10T10:00:00Z',
  )
  assert.equal(saved2.status, 200)
  service.state.serviceBasis.serviceRevision = 3
  service.state.serviceBasis.effectivePolicyRef.revision = 3

  // Send undated v2 -> supersedes v1, releases active Hold, leaves v1 untouched.
  const v2 = service.send(
    ids.workspaceId,
    { confirmSend: true, draftRevision: 2, expectedServiceRevision: 3 },
    '2027-01-10T10:05:00Z',
    ids.proposalVersion2Id,
    ids.hold2Id,
  )
  assert.equal(v2.status, 201)
  assert.equal(v2.body.hold, null)
  assert.equal(service.state.activeHold, null)
  assert.equal(v2.body.clientProjection.visibleLineItems, undefined)

  // Compare v1 and v2: v1 stays immutable with original total 75007 and actionable: false.
  const cmp = service.compare(
    ids.workspaceId,
    ids.proposalVersion1Id,
    ids.proposalVersion2Id,
    '2027-01-10T10:06:00Z',
  )
  assert.equal(cmp.status, 200)
  assert.equal(
    ajv.getSchema(`${BASE_SCHEMA_ID}#/$defs/ProposalVersionComparison`)(cmp.body),
    true,
    JSON.stringify(ajv.errors),
  )
  assert.equal(cmp.body.fromVersion.status, 'Superseded')
  assert.equal(cmp.body.fromVersion.actionable, false)
  assert.equal(cmp.body.fromVersion.hold.status, 'Released')
  assert.equal(cmp.body.fromVersion.pricingSnapshot.totalAmount.amount, 75007)
  assert.equal(cmp.body.diff.priceChanged, true)
  assert.equal(cmp.body.diff.scheduleChanged, true)
  assert.equal(cmp.body.diff.usageRightsChanged, true)
  assert.equal(cmp.body.diff.lineItemDetailVisibilityChanged, true)
  assert.equal(cmp.body.diff.serviceRevisionChanged, true)

  // Lazy expiry transitions valid v2 to expired after expiresAt.
  const expired = service.getVersion(
    ids.workspaceId,
    ids.proposalVersion2Id,
    '2027-01-20T00:00:00Z',
  )
  assert.equal(expired.status, 200)
  assert.equal(expired.body.status, 'Expired')
  assert.equal(expired.body.actionable, false)
})

test('capacity evidence clones busiestDates across preview, confirmation, and sent reads', () => {
  const { ids } = cases.fixtures
  const service = createReferenceProposalService(makeBaseState())
  const saved = service.saveDraft(
    ids.workspaceId,
    { ...cases.validSchemas[1].payload, expectedDraftRevision: 0 },
    '2027-01-10T09:00:00Z',
  )
  assert.equal(saved.status, 201)

  const preview = service.preview(
    ids.workspaceId,
    { draftRevision: 1, expectedServiceRevision: 2 },
    '2027-01-10T09:05:00Z',
  )
  assert.equal(preview.status, 200)

  // Mutating the live array must not alter earlier preview evidence and must invalidate send.
  service.state.capacity.busiestDates.push('2027-02-05')
  assert.deepEqual(preview.body.confirmationGates.capacityEvidence.busiestDates, ['2027-02-04'])

  const invalidated = service.send(
    ids.workspaceId,
    {
      confirmSend: true,
      draftRevision: 1,
      expectedServiceRevision: 2,
      capacityConfirmation: {
        confirmedOverCapacity: true,
        evidence: preview.body.confirmationGates.capacityEvidence,
      },
      usageRightsConfirmation: {
        confirmedRightsDifference: true,
        evidence: preview.body.confirmationGates.usageRightsEvidence,
      },
    },
    '2027-01-10T09:10:00Z',
    ids.proposalVersion1Id,
    ids.hold1Id,
  )
  assert.equal(invalidated.status, 409)
  assert.equal(invalidated.body.code, 'capacity_confirmation_invalidated')
  assert.deepEqual(invalidated.body.capacityInvalidationReasons, ['busiest_dates_changed'])

  // Mutating after send must not alter the recorded confirmation evidence.
  const freshPreview = service.preview(
    ids.workspaceId,
    { draftRevision: 1, expectedServiceRevision: 2 },
    '2027-01-10T09:11:00Z',
  )
  const sent = service.send(
    ids.workspaceId,
    {
      confirmSend: true,
      draftRevision: 1,
      expectedServiceRevision: 2,
      capacityConfirmation: {
        confirmedOverCapacity: true,
        evidence: freshPreview.body.confirmationGates.capacityEvidence,
      },
      usageRightsConfirmation: {
        confirmedRightsDifference: true,
        evidence: freshPreview.body.confirmationGates.usageRightsEvidence,
      },
    },
    '2027-01-10T09:12:00Z',
    ids.proposalVersion1Id,
    ids.hold1Id,
  )
  assert.equal(sent.status, 201)
  service.state.capacity.busiestDates.push('2027-02-06')
  const readBack = service.getVersion(
    ids.workspaceId,
    ids.proposalVersion1Id,
    '2027-01-10T09:13:00Z',
  )
  assert.deepEqual(readBack.body.confirmations.capacity.evidence.busiestDates, [
    '2027-02-04',
    '2027-02-05',
  ])
})

test('version diff detects extraRevisionPrice changes and Lexical link destination changes', () => {
  const { ids } = cases.fixtures
  const base = makeBaseState()
  base.capacity.peakCount = 1
  base.intendedUse = 'Personal portfolio use only'
  const service = createReferenceProposalService(base)

  const linkTerms = url => ({
    editor: 'lexical',
    schemaVersion: 1,
    root: {
      type: 'root',
      direction: 'ltr',
      format: '',
      indent: 0,
      version: 1,
      children: [
        {
          type: 'paragraph',
          blockId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
          direction: 'ltr',
          format: '',
          indent: 0,
          version: 1,
          children: [
            {
              type: 'link',
              rel: 'noopener noreferrer',
              target: '_blank',
              url,
              version: 1,
              children: [
                {
                  type: 'text',
                  detail: 0,
                  format: 0,
                  mode: 'normal',
                  style: '',
                  text: 'Terms',
                  version: 1,
                },
              ],
            },
          ],
        },
      ],
    },
  })

  const draft1 = {
    ...cases.validSchemas[1].payload.draft,
    extraRevisionPrice: { amount: 10000, currency: 'IDR' },
    termsDocument: linkTerms('https://example.com/terms-a'),
  }
  assert.equal(
    service.saveDraft(
      ids.workspaceId,
      { draft: draft1, expectedDraftRevision: 0, saveKind: 'manual' },
      '2027-01-10T09:00:00Z',
    ).status,
    201,
  )
  assert.equal(
    service.send(
      ids.workspaceId,
      { confirmSend: true, draftRevision: 1, expectedServiceRevision: 2 },
      '2027-01-10T09:05:00Z',
      ids.proposalVersion1Id,
      ids.hold1Id,
    ).status,
    201,
  )

  const draft2 = {
    ...draft1,
    extraRevisionPrice: { amount: 90000, currency: 'IDR' },
    termsDocument: linkTerms('https://example.com/terms-b'),
  }
  assert.equal(
    service.saveDraft(
      ids.workspaceId,
      { draft: draft2, expectedDraftRevision: 1, saveKind: 'manual' },
      '2027-01-10T09:10:00Z',
    ).status,
    200,
  )
  assert.equal(
    service.send(
      ids.workspaceId,
      { confirmSend: true, draftRevision: 2, expectedServiceRevision: 2 },
      '2027-01-10T09:15:00Z',
      ids.proposalVersion2Id,
      ids.hold2Id,
    ).status,
    201,
  )

  const cmp = service.compare(
    ids.workspaceId,
    ids.proposalVersion1Id,
    ids.proposalVersion2Id,
    '2027-01-10T09:16:00Z',
  )
  assert.equal(cmp.status, 200)
  assert.equal(
    cmp.body.fromVersion.pricingSnapshot.totalAmount.amount,
    cmp.body.toVersion.pricingSnapshot.totalAmount.amount,
  )
  assert.equal(
    cmp.body.fromVersion.termsSnapshot.resolvedTerms.renderedPlainText,
    cmp.body.toVersion.termsSnapshot.resolvedTerms.renderedPlainText,
  )
  assert.equal(cmp.body.diff.priceChanged, true)
  assert.equal(cmp.body.diff.termsChanged, true)
})

test('currency mismatch, suggestion-linked custom items, and lexical errors return documented errors', () => {
  const { ids } = cases.fixtures
  const suggestionId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'
  const base = makeBaseState()
  base.capacity.peakCount = 1
  base.intendedUse = 'Personal portfolio use only'
  base.policySuggestions = [
    {
      includedInTotal: false,
      label: 'Extra character turnaround prep',
      proposedQuantity: 1,
      proposedUnitRule: { kind: 'fixed', unitAmount: { amount: 15000, currency: 'IDR' } },
      status: 'pending_confirmation',
      suggestionId,
      citations: [
        {
          locator: { kind: 'Field', pointer: '/pricingNotes/turnaround' },
          source: { id: ids.serviceId, kind: 'ServicePolicy', revision: 2 },
        },
      ],
    },
  ]
  const service = createReferenceProposalService(base)

  // Mismatched extraRevisionPrice currency returns 422 currency_mismatch.
  const badExtra = {
    ...cases.validSchemas[1].payload.draft,
    extraRevisionPrice: { amount: 1000, currency: 'USD' },
  }
  service.saveDraft(
    ids.workspaceId,
    { draft: badExtra, expectedDraftRevision: 0, saveKind: 'manual' },
    '2027-01-10T09:00:00Z',
  )
  assert.deepEqual(
    service.preview(
      ids.workspaceId,
      { draftRevision: 1, expectedServiceRevision: 2 },
      '2027-01-10T09:01:00Z',
    ),
    { code: 'currency_mismatch', status: 422 },
  )
  assert.deepEqual(
    service.send(
      ids.workspaceId,
      { confirmSend: true, draftRevision: 1, expectedServiceRevision: 2 },
      '2027-01-10T09:02:00Z',
      ids.proposalVersion1Id,
      ids.hold1Id,
    ),
    { code: 'currency_mismatch', status: 422 },
  )

  // Mismatched customItem currency propagates evaluatePricing's 422 currency_mismatch instead of throwing.
  const badItem = {
    ...cases.validSchemas[1].payload.draft,
    customItems: [
      {
        ...cases.validSchemas[1].payload.draft.customItems[0],
        unitRule: { kind: 'fixed', unitAmount: { amount: 15000, currency: 'USD' } },
      },
    ],
  }
  service.saveDraft(
    ids.workspaceId,
    { draft: badItem, expectedDraftRevision: 1, saveKind: 'manual' },
    '2027-01-10T09:03:00Z',
  )
  assert.equal(
    service.preview(
      ids.workspaceId,
      { draftRevision: 2, expectedServiceRevision: 2 },
      '2027-01-10T09:04:00Z',
    ).code,
    'currency_mismatch',
  )
  assert.equal(
    service.send(
      ids.workspaceId,
      { confirmSend: true, draftRevision: 2, expectedServiceRevision: 2 },
      '2027-01-10T09:05:00Z',
      ids.proposalVersion1Id,
      ids.hold1Id,
    ).code,
    'currency_mismatch',
  )

  // Invalid Lexical document returns 422 invalid_terms_document instead of throwing.
  const badTerms = {
    ...cases.validSchemas[1].payload.draft,
    termsDocument: { editor: 'lexical', root: { type: 'root', children: [] }, schemaVersion: 1 },
  }
  service.saveDraft(
    ids.workspaceId,
    { draft: badTerms, expectedDraftRevision: 2, saveKind: 'manual' },
    '2027-01-10T09:06:00Z',
  )
  const termsPreview = service.preview(
    ids.workspaceId,
    { draftRevision: 3, expectedServiceRevision: 2 },
    '2027-01-10T09:07:00Z',
  )
  assert.equal(termsPreview.status, 422)
  assert.equal(termsPreview.code, 'invalid_terms_document')
  const termsSend = service.send(
    ids.workspaceId,
    { confirmSend: true, draftRevision: 3, expectedServiceRevision: 2 },
    '2027-01-10T09:08:00Z',
    ids.proposalVersion1Id,
    ids.hold1Id,
  )
  assert.equal(termsSend.status, 422)
  assert.equal(termsSend.code, 'invalid_terms_document')

  // Unknown sourceSuggestionId returns 422 instead of throwing.
  const unknownLinked = {
    ...cases.validSchemas[1].payload.draft,
    customItems: [
      {
        ...cases.validSchemas[1].payload.draft.customItems[0],
        sourceSuggestionId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
      },
    ],
  }
  service.saveDraft(
    ids.workspaceId,
    { draft: unknownLinked, expectedDraftRevision: 3, saveKind: 'manual' },
    '2027-01-10T09:09:00Z',
  )
  assert.equal(
    service.preview(
      ids.workspaceId,
      { draftRevision: 4, expectedServiceRevision: 2 },
      '2027-01-10T09:10:00Z',
    ).status,
    422,
  )

  // Valid suggestion-linked customItem succeeds in both preview and send with no new analysis run.
  const validLinked = {
    ...cases.validSchemas[1].payload.draft,
    customItems: [
      {
        ...cases.validSchemas[1].payload.draft.customItems[0],
        sourceSuggestionId: suggestionId,
      },
    ],
  }
  service.saveDraft(
    ids.workspaceId,
    { draft: validLinked, expectedDraftRevision: 4, saveKind: 'manual' },
    '2027-01-10T09:11:00Z',
  )
  const linkedPreview = service.preview(
    ids.workspaceId,
    { draftRevision: 5, expectedServiceRevision: 2 },
    '2027-01-10T09:12:00Z',
  )
  assert.equal(linkedPreview.status, 200)
  assert.equal(linkedPreview.body.pricingSnapshot.customItems[0].sourceSuggestionId, suggestionId)
  const linkedSend = service.send(
    ids.workspaceId,
    { confirmSend: true, draftRevision: 5, expectedServiceRevision: 2 },
    '2027-01-10T09:13:00Z',
    ids.proposalVersion1Id,
    ids.hold1Id,
  )
  assert.equal(linkedSend.status, 201)
  assert.equal(linkedSend.body.pricingSnapshot.customItems[0].sourceSuggestionId, suggestionId)
})

test('preview excludes logically expired Holds without mutating state', () => {
  const { ids } = cases.fixtures
  const base = makeBaseState()
  base.capacity.peakCount = 1
  base.intendedUse = 'Personal portfolio use only'
  const service = createReferenceProposalService(base)

  const datedDraft = {
    ...cases.validSchemas[1].payload.draft,
    validityHours: 24,
  }
  assert.equal(
    service.saveDraft(
      ids.workspaceId,
      { draft: datedDraft, expectedDraftRevision: 0, saveKind: 'manual' },
      '2027-01-10T09:00:00Z',
    ).status,
    201,
  )
  const sent = service.send(
    ids.workspaceId,
    { confirmSend: true, draftRevision: 1, expectedServiceRevision: 2 },
    '2027-01-10T09:00:00Z',
    ids.proposalVersion1Id,
    ids.hold1Id,
  )
  assert.equal(sent.status, 201)
  assert.equal(service.state.activeHold.status, 'Active')

  // Before expiry, dated preview replaces the active Hold.
  const beforeExpiry = service.preview(
    ids.workspaceId,
    { draftRevision: 1, expectedServiceRevision: 2 },
    '2027-01-11T08:59:59Z',
  )
  assert.equal(beforeExpiry.body.holdEffect, 'replace_active_hold')

  // At expiry without a lazy-expiry read, dated preview creates a tentative Hold and does not mutate state.
  const atExpiryDated = service.preview(
    ids.workspaceId,
    { draftRevision: 1, expectedServiceRevision: 2 },
    '2027-01-11T09:00:00Z',
  )
  assert.equal(atExpiryDated.body.holdEffect, 'create_tentative_hold')
  assert.equal(service.state.activeHold.status, 'Active')
  assert.equal(service.state.versions[0].status, 'Valid')

  // Undated draft after expiry reports no_hold instead of release_active_hold.
  assert.equal(
    service.saveDraft(
      ids.workspaceId,
      {
        draft: { ...datedDraft, schedule: { dateFlexibility: 'Q1 2027', kind: 'undated' } },
        expectedDraftRevision: 1,
        saveKind: 'manual',
      },
      '2027-01-11T09:01:00Z',
    ).status,
    200,
  )
  const atExpiryUndated = service.preview(
    ids.workspaceId,
    { draftRevision: 2, expectedServiceRevision: 2 },
    '2027-01-11T09:02:00Z',
  )
  assert.equal(atExpiryUndated.body.holdEffect, 'no_hold')
  assert.equal(service.state.activeHold.status, 'Active')
  assert.equal(service.state.versions[0].status, 'Valid')
})

test('bundled operation 409 response schemas enforce specialized stale and confirmation payloads', () => {
  const bundle = loadBundledHttpV2()
  const ajv = createAjv()
  const bundleId = 'http-v2/openapi.json'
  ajv.addSchema(bundle, bundleId)

  const escapePtr = segment => segment.replaceAll('~', '~0').replaceAll('/', '~1')
  const get409Validator = (pathKey, method) => {
    const ref = `${bundleId}#/paths/${escapePtr(pathKey)}/${method}/responses/409/content/application~1problem+json/schema`
    const validate = ajv.getSchema(ref)
    assert.ok(validate, `missing 409 schema for ${method} ${pathKey}`)
    return validate
  }

  const save409 = get409Validator('/workspace/commissions/{commissionId}/draft', 'put')
  const preview409 = get409Validator(
    '/workspace/commissions/{commissionId}/proposals/preview',
    'post',
  )
  const send409 = get409Validator('/workspace/commissions/{commissionId}/proposals', 'post')

  const staleDraft = cases.validSchemas.find(e => e.def === 'StaleDraftConflictProblem').payload
  const { currentDraft: _omitDraft, ...staleWithoutDraft } = staleDraft
  const commissionNotOpen = {
    type: 'https://beresin.example/problems/commission-not-open',
    code: 'commission_not_open',
    status: 409,
    title: 'Commission is not open',
  }
  const serviceMismatch = {
    type: 'https://beresin.example/problems/service-revision-mismatch',
    code: 'service_revision_mismatch',
    status: 409,
    title: 'Service revision mismatch',
  }
  const confirmReq = cases.validSchemas.find(e => e.def === 'SendProposalVersionRequest').payload
  const capRequired = {
    type: 'https://beresin.example/problems/capacity-confirmation-required',
    capacityEvidence: confirmReq.capacityConfirmation.evidence,
    code: 'capacity_confirmation_required',
    status: 409,
    title: 'Over-capacity confirmation required',
    usageRightsEvidence: confirmReq.usageRightsConfirmation.evidence,
  }
  const { capacityEvidence: _omitCap, ...capMissingCapacity } = capRequired
  const { usageRightsEvidence: _omitRights, ...capMissingRights } = capRequired

  // saveCommissionDraft 409
  assert.equal(save409(staleDraft), true)
  assert.equal(save409(commissionNotOpen), true)
  assert.equal(save409(staleWithoutDraft), false)
  assert.equal(save409(serviceMismatch), false)
  assert.equal(save409(capRequired), false)
  assert.equal(save409({ ...commissionNotOpen, status: 422 }), false)

  // previewProposalSend 409
  assert.equal(preview409(staleDraft), true)
  assert.equal(preview409(commissionNotOpen), true)
  assert.equal(preview409(serviceMismatch), true)
  assert.equal(preview409(staleWithoutDraft), false)
  assert.equal(preview409(capRequired), false)

  // sendProposalVersion 409
  assert.equal(send409(staleDraft), true)
  assert.equal(send409(commissionNotOpen), true)
  assert.equal(send409(serviceMismatch), true)
  assert.equal(send409(capRequired), true)
  assert.equal(send409(staleWithoutDraft), false)
  assert.equal(send409(capMissingCapacity), false)
  assert.equal(send409(capMissingRights), false)
  assert.equal(
    send409({
      ...capRequired,
      code: 'capacity_confirmation_invalidated',
    }),
    false,
  )
  assert.equal(
    send409({
      ...capRequired,
      code: 'usage_rights_confirmation_invalidated',
    }),
    false,
  )
  assert.equal(send409({ ...commissionNotOpen, code: 'unexpected_conflict' }), false)
})
