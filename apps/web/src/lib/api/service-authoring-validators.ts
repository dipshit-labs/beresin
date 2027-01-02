import type {
  AuthorizedServiceAuthoringRecord,
  AuthorizedServiceRevisionSnapshot,
  CreateWorkspaceServiceRequest,
  PublicServiceDetail,
  UpdateWorkspaceServiceRequest,
  WorkspaceDefaultPolicy,
  WorkspaceDefaultPolicyPatch,
  WorkspaceDefaultPolicyUpdateResult,
  WorkspaceServiceListResponse,
} from './service-authoring-v2'

import {
  exceedsCodePointLimit,
  validateLexicalTermsDocument,
} from '@/features/service-authoring/lexical-terms'

const CURRENCY_PATTERN = /^[A-Z]{3}$/
const FIELD_PROVENANCE_KEYS = [
  'includedRevisionCount',
  'offeredUsageRights',
  'termsDocument',
  'privatePolicyGuidance',
] as const
const PUBLIC_EFFECTIVE_FORBIDDEN_KEYS = [
  'privatePolicyGuidance',
  'termsDocument',
  'effectivePolicyRef',
  'workspaceDefaultPolicyRef',
  'serviceOverridePolicyRevision',
  'fieldSources',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isNonBlankString(value: unknown, maxCodePoints: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    !exceedsCodePointLimit(value, maxCodePoints)
  )
}

function isNonBlankStringUnbounded(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function isValidPolicyRule(rule: unknown, valueCheck: (val: unknown) => boolean): boolean {
  if (!isRecord(rule)) return false
  if (rule.mode === 'inherit') return Object.keys(rule).length === 1
  if (rule.mode === 'override') {
    return Object.keys(rule).length === 2 && 'value' in rule && valueCheck(rule.value)
  }
  return false
}

export function isValidServicePolicyConfiguration(value: unknown): boolean {
  if (!isRecord(value) || Object.keys(value).length !== 4) return false
  return (
    isValidPolicyRule(
      value.includedRevisionCount,
      v => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 999,
    ) &&
    isValidPolicyRule(value.offeredUsageRights, v => isNonBlankString(v, 500)) &&
    isValidPolicyRule(value.termsDocument, v => validateLexicalTermsDocument(v) === null) &&
    isValidPolicyRule(value.privatePolicyGuidance, v => v === null || isNonBlankString(v, 4000))
  )
}

export function isValidEffectivePolicyFieldProvenance(value: unknown): boolean {
  if (!isRecord(value) || Object.keys(value).length !== 4) return false
  return FIELD_PROVENANCE_KEYS.every(
    key => value[key] === 'workspace_default' || value[key] === 'service_override',
  )
}

function containsUnresolvedDynamicField(node: unknown): boolean {
  if (!isRecord(node)) return false
  if (node.type === 'dynamic-field') return true
  if (Array.isArray(node.children)) {
    return node.children.some(child => containsUnresolvedDynamicField(child))
  }
  return false
}

export function isValidResolvedLexicalTermsDocument(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.sourcePolicyRef) || !isRecord(value.root)) return false
  return (
    value.schemaVersion === 1 &&
    value.editor === 'lexical' &&
    isPositiveSafeInt(value.serviceRevision) &&
    !containsUnresolvedDynamicField(value.root)
  )
}

export function isValidPublicResolvedLexicalTermsDocument(value: unknown): boolean {
  if (!isRecord(value) || 'sourcePolicyRef' in value || !isRecord(value.root)) return false
  return (
    value.schemaVersion === 1 &&
    value.editor === 'lexical' &&
    isPositiveSafeInt(value.serviceRevision) &&
    !containsUnresolvedDynamicField(value.root)
  )
}

export function isValidAuthorizedEffectivePolicy(value: unknown): boolean {
  if (!isRecord(value) || !isValidEffectivePolicyFieldProvenance(value.fieldSources)) return false
  const fieldSources = value.fieldSources as Record<string, string>
  const allInherit = FIELD_PROVENANCE_KEYS.every(k => fieldSources[k] === 'workspace_default')
  if (allInherit && value.serviceOverridePolicyRevision !== null) return false
  if (!allInherit && !isPositiveSafeInt(value.serviceOverridePolicyRevision)) return false
  return (
    isRecord(value.effectivePolicyRef) &&
    isRecord(value.workspaceDefaultPolicyRef) &&
    isValidResolvedLexicalTermsDocument(value.resolvedTerms)
  )
}

export function isValidPublicEffectivePolicy(value: unknown): boolean {
  if (!isRecord(value)) return false
  return (
    PUBLIC_EFFECTIVE_FORBIDDEN_KEYS.every(key => !(key in value)) &&
    typeof value.includedRevisionCount === 'number' &&
    isNonBlankString(value.offeredUsageRights, 500) &&
    isValidPublicResolvedLexicalTermsDocument(value.resolvedTerms)
  )
}

export function isValidMoney(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.currency === 'string' &&
    CURRENCY_PATTERN.test(value.currency) &&
    isNonNegativeSafeInt(value.amount)
  )
}

function isValidPricingUnitRule(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (value.kind === 'fixed') {
    return isValidMoney(value.unitAmount) && !('basisPoints' in value)
  }
  if (value.kind === 'percentage') {
    return isNonNegativeSafeInt(value.basisPoints) && !('unitAmount' in value)
  }
  return false
}

function isValidAdditionalTurnaroundRule(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (value.enabled === false) {
    return !('workingDaysPerUnit' in value)
  }
  if (value.enabled === true) {
    return isPositiveSafeInt(value.workingDaysPerUnit)
  }
  return false
}

function isValidLinkedFormChoiceRef(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.fieldId === 'string' &&
    value.fieldId.length > 0 &&
    typeof value.optionId === 'string' &&
    value.optionId.length > 0
  )
}

function isValidAuthorizedAddOnOption(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (
    typeof value.addOnId !== 'string' ||
    value.addOnId.length === 0 ||
    !isNonBlankStringUnbounded(value.label) ||
    (value.visibility !== 'client_selectable' && value.visibility !== 'quote_only') ||
    !isValidPricingUnitRule(value.unitRule) ||
    value.defaultQuantity !== 1 ||
    !isPositiveSafeInt(value.maxQuantity) ||
    !isValidAdditionalTurnaroundRule(value.additionalTurnaround)
  ) {
    return false
  }
  if (value.description !== undefined && !isNonBlankStringUnbounded(value.description)) return false
  if (value.agentGuidance !== undefined && !isNonBlankStringUnbounded(value.agentGuidance)) {
    return false
  }
  if (value.linkedFormChoice !== undefined && !isValidLinkedFormChoiceRef(value.linkedFormChoice)) {
    return false
  }
  return true
}

function isValidAuthorizedAddOnGroup(value: unknown): boolean {
  if (!isRecord(value)) return false
  return (
    typeof value.groupId === 'string' &&
    value.groupId.length > 0 &&
    isNonBlankStringUnbounded(value.label) &&
    typeof value.required === 'boolean' &&
    (value.selectionMode === 'single' || value.selectionMode === 'multiple') &&
    Array.isArray(value.options) &&
    value.options.length > 0 &&
    value.options.every(isValidAuthorizedAddOnOption)
  )
}

export function isValidAuthorizedServicePricingBasis(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (value.agentGuidance !== undefined && !isNonBlankStringUnbounded(value.agentGuidance)) {
    return false
  }
  if (value.effectivePolicyRef !== undefined && !isRecord(value.effectivePolicyRef)) {
    return false
  }
  return (
    typeof value.serviceId === 'string' &&
    value.serviceId.length > 0 &&
    isPositiveSafeInt(value.serviceRevision) &&
    isValidMoney(value.basePrice) &&
    isPositiveSafeInt(value.baseEstimatedTurnaroundWorkingDays) &&
    Array.isArray(value.addOnGroups) &&
    value.addOnGroups.every(isValidAuthorizedAddOnGroup)
  )
}

export function isValidPublicAddOnGroups(groups: unknown): boolean {
  if (!Array.isArray(groups)) return false
  return groups.every(group => {
    if (!isRecord(group) || !Array.isArray(group.options)) return false
    return group.options.every(
      opt => isRecord(opt) && opt.visibility === 'client_selectable' && !('agentGuidance' in opt),
    )
  })
}

export function isValidServiceRequestFormAuthoringConfig(value: unknown): boolean {
  return (
    isRecord(value) &&
    value.schemaVersion === 2 &&
    Array.isArray(value.fields) &&
    !('serviceId' in value) &&
    !('serviceRevision' in value)
  )
}

export function isValidPublicRequestFormConfiguration(value: unknown): boolean {
  return (
    isRecord(value) &&
    value.schemaVersion === 2 &&
    typeof value.serviceId === 'string' &&
    isPositiveSafeInt(value.serviceRevision) &&
    Array.isArray(value.fields)
  )
}

export function isValidWorkspaceDefaultPolicy(value: unknown): value is WorkspaceDefaultPolicy {
  return (
    isRecord(value) &&
    typeof value.policyId === 'string' &&
    typeof value.workspaceId === 'string' &&
    isPositiveSafeInt(value.policyRevision) &&
    typeof value.currency === 'string' &&
    CURRENCY_PATTERN.test(value.currency) &&
    isNonBlankString(value.publicDesignerName, 120) &&
    typeof value.includedRevisionCount === 'number' &&
    Number.isInteger(value.includedRevisionCount) &&
    value.includedRevisionCount >= 0 &&
    value.includedRevisionCount <= 999 &&
    isNonBlankString(value.offeredUsageRights, 500) &&
    validateLexicalTermsDocument(value.termsDocument) === null &&
    (value.privatePolicyGuidance === null || isNonBlankString(value.privatePolicyGuidance, 4000))
  )
}

export function isValidWorkspaceDefaultPolicyPatch(
  value: unknown,
): value is WorkspaceDefaultPolicyPatch {
  if (!isRecord(value)) return false
  const keys = Object.keys(value)
  if (keys.length === 0 || (keys.length === 1 && keys[0] === 'expectedPolicyRevision')) return false
  if ('termsDocument' in value && validateLexicalTermsDocument(value.termsDocument) !== null) {
    return false
  }
  return true
}

export function isValidWorkspaceDefaultPolicyUpdateResult(
  value: unknown,
): value is WorkspaceDefaultPolicyUpdateResult {
  if (!isRecord(value) || !Array.isArray(value.advancedInheritingServiceIds)) return false
  const ids = value.advancedInheritingServiceIds as unknown[]
  return (
    isValidWorkspaceDefaultPolicy(value.workspaceDefaultPolicy) && new Set(ids).size === ids.length
  )
}

export function isValidCreateWorkspaceServiceRequest(
  value: unknown,
): value is CreateWorkspaceServiceRequest {
  return (
    isRecord(value) &&
    !('serviceId' in value) &&
    !('serviceRevision' in value) &&
    isValidMoney(value.basePrice) &&
    isPositiveSafeInt(value.baseEstimatedTurnaroundWorkingDays) &&
    isValidServicePolicyConfiguration(value.policyConfiguration) &&
    isValidServiceRequestFormAuthoringConfig(value.requestFormConfig)
  )
}

export function isValidUpdateWorkspaceServicePatch(
  value: unknown,
): value is UpdateWorkspaceServiceRequest {
  if (!isRecord(value)) return false
  const keys = Object.keys(value)
  if (keys.length === 0 || (keys.length === 1 && keys[0] === 'expectedServiceRevision')) {
    return false
  }
  if ('serviceId' in value || 'serviceRevision' in value) return false
  if (
    'policyConfiguration' in value &&
    !isValidServicePolicyConfiguration(value.policyConfiguration)
  ) {
    return false
  }
  if (
    'requestFormConfig' in value &&
    !isValidServiceRequestFormAuthoringConfig(value.requestFormConfig)
  ) {
    return false
  }
  return true
}

export function isValidAuthorizedServiceAuthoringRecord(
  value: unknown,
): value is AuthorizedServiceAuthoringRecord {
  return (
    isRecord(value) &&
    typeof value.serviceId === 'string' &&
    value.serviceId.length > 0 &&
    typeof value.workspaceId === 'string' &&
    value.workspaceId.length > 0 &&
    isPositiveSafeInt(value.serviceRevision) &&
    isNonBlankString(value.slug, 80) &&
    isNonBlankString(value.name, 120) &&
    isNonBlankString(value.summary, 500) &&
    typeof value.serviceIntakeOpen === 'boolean' &&
    typeof value.workspaceIntakeOpen === 'boolean' &&
    (value.archivedAt === null || typeof value.archivedAt === 'string') &&
    (value.serviceAgentGuidance === null || isNonBlankString(value.serviceAgentGuidance, 4000)) &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string' &&
    isValidAuthorizedServicePricingBasis(value.pricingBasis) &&
    isValidServicePolicyConfiguration(value.policyConfiguration) &&
    isValidAuthorizedEffectivePolicy(value.effectivePolicy) &&
    isValidPublicRequestFormConfiguration(value.requestForm)
  )
}

export function isValidAuthorizedServiceRevisionSnapshot(
  value: unknown,
): value is AuthorizedServiceRevisionSnapshot {
  return (
    isRecord(value) &&
    typeof value.serviceId === 'string' &&
    value.serviceId.length > 0 &&
    typeof value.workspaceId === 'string' &&
    value.workspaceId.length > 0 &&
    isPositiveSafeInt(value.serviceRevision) &&
    typeof value.isLatestRevision === 'boolean' &&
    isPositiveSafeInt(value.latestServiceRevision) &&
    isNonBlankString(value.slug, 80) &&
    isNonBlankString(value.name, 120) &&
    isNonBlankString(value.summary, 500) &&
    typeof value.serviceIntakeOpen === 'boolean' &&
    (value.serviceAgentGuidance === null || isNonBlankString(value.serviceAgentGuidance, 4000)) &&
    typeof value.recordedAt === 'string' &&
    isValidAuthorizedServicePricingBasis(value.pricingBasis) &&
    isValidServicePolicyConfiguration(value.policyConfiguration) &&
    isValidAuthorizedEffectivePolicy(value.effectivePolicy) &&
    isValidPublicRequestFormConfiguration(value.requestForm)
  )
}

export function isValidWorkspaceServiceListResponse(
  value: unknown,
): value is WorkspaceServiceListResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.items) &&
    value.items.every(isValidAuthorizedServiceAuthoringRecord)
  )
}

export function isValidPublicServiceDetail(value: unknown): value is PublicServiceDetail {
  if (!isRecord(value) || !isRecord(value.pricingBasis)) return false
  if (
    'serviceAgentGuidance' in value ||
    'workspaceId' in value ||
    'accountEmail' in value ||
    'published' in value
  ) {
    return false
  }
  if (
    'samples' in value &&
    (!Array.isArray(value.samples) ||
      value.samples.some(sample => !isRecord(sample) || 'storageKey' in sample))
  ) {
    return false
  }
  if (
    'slugResolution' in value &&
    (!isRecord(value.slugResolution) || value.slugResolution.destinationKind !== 'direct_service')
  ) {
    return false
  }
  return (
    typeof value.serviceId === 'string' &&
    isPositiveSafeInt(value.serviceRevision) &&
    !('agentGuidance' in value.pricingBasis) &&
    !('effectivePolicyRef' in value.pricingBasis) &&
    isValidMoney(value.pricingBasis.basePrice) &&
    isValidPublicAddOnGroups(value.pricingBasis.addOnGroups) &&
    isValidPublicEffectivePolicy(value.effectivePolicy) &&
    isValidPublicRequestFormConfiguration(value.requestForm)
  )
}
