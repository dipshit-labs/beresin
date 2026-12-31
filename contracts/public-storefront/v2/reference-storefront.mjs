import { isDeepStrictEqual } from 'node:util'

import { evaluatePricing, projectPublicBasis } from '../../pricing/v2/reference-pricing.mjs'
import { exceedsCharacterLimit } from '../../service-authoring/v2/lexical.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SAFE_HTTPS_URL_PATTERN =
  /^https:\/\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*(?::(?:[1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d{2}|655[0-2]\d|6553[0-5]))?(?:[/?#]\S*)?$/
// Rejects dot segments (including whitespace-padded), slashes, backslashes, control chars, and whitespace-only names.
// oxlint-disable-next-line no-control-regex -- Control characters are explicitly forbidden in file names.
const IMAGE_FILE_NAME_PATTERN = /^(?!\s*\.\.?\s*$)(?=.*\S)[^/\\\u0000-\u001F\u007F-\u009F]+$/
const ALLOWED_IMAGE_CONTENT_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const ALLOWED_PROFILE_MEDIA_PURPOSES = new Set(['avatar', 'portfolio'])
const IMAGE_EXTENSIONS = Object.freeze({
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
})

const LIMITS = Object.freeze({
  altText: 200,
  biography: 2000,
  caption: 500,
  displayName: 120,
  fileName: 255,
  imageSizeBytes: 10_000_000,
  linkLabel: 80,
  portfolioItems: 24,
  publicLinks: 10,
  serviceSamples: 50,
  slug: 80,
  url: 512,
})

const PROFILE_PATCH_KEYS = new Set([
  'expectedProfileRevision',
  'published',
  'workspaceIntakeOpen',
  'publicDisplayName',
  'designerSlug',
  'avatar',
  'biography',
  'publicLocation',
  'publicTimezone',
  'publicLinks',
  'portfolio',
])

const SERVICE_STOREFRONT_PATCH_KEYS = new Set([
  'expectedServiceRevision',
  'published',
  'serviceIntakeOpen',
  'samples',
])

const LINK_INPUT_KEYS = new Set(['linkId', 'label', 'url'])
const PORTFOLIO_INPUT_KEYS = new Set(['itemId', 'title', 'caption', 'mediaId', 'altText'])
const AVATAR_INPUT_KEYS = new Set(['mediaId', 'altText'])
const SAMPLE_INPUT_KEYS = new Set(['sampleId', 'altText'])
const PROFILE_UPLOAD_KEYS = new Set(['purpose', 'fileName', 'contentType', 'sizeBytes'])
const SAMPLE_UPLOAD_KEYS = new Set(['fileName', 'contentType', 'sizeBytes'])

const PROBLEM_TITLES = Object.freeze({
  designer_slug_conflict: 'Designer slug is already reserved',
  forbidden: 'Forbidden',
  invalid_profile_configuration: 'Invalid Profile configuration',
  invalid_public_media: 'Invalid public media',
  invalid_request: 'Invalid request',
  invalid_terms_document: 'Invalid Terms document',
  not_found: 'Not found',
  profile_revision_conflict: 'Profile revision conflict',
  revision_exhausted: 'Revision limit reached',
  service_archived: 'Service is archived',
  service_revision_conflict: 'Service revision conflict',
  unauthorized: 'Unauthorized',
})

const TYPE_CHECKERS = {
  array: value => Array.isArray(value),
  boolean: value => typeof value === 'boolean',
  string: value => typeof value === 'string',
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isPositiveSafeInteger(value) {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= Number.MAX_SAFE_INTEGER
  )
}

function checkRevisionIncrement(revision, key) {
  if (revision < Number.MAX_SAFE_INTEGER) return null
  return storefrontProblem(409, 'revision_exhausted', `/${key}`, `${key} is at its maximum`)
}

function isNonBlankString(value) {
  return typeof value === 'string' && value.length > 0 && /\S/.test(value)
}

function isNonBlankWithinLimit(value, limit) {
  return isNonBlankString(value) && !exceedsCharacterLimit(value, limit)
}

function isValidSlug(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= LIMITS.slug &&
    SLUG_PATTERN.test(value)
  )
}

function isValidHttpsUrl(value) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    exceedsCharacterLimit(value, LIMITS.url) ||
    !SAFE_HTTPS_URL_PATTERN.test(value)
  ) {
    return false
  }
  try {
    const parsed = new URL(value)
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.length > 0 &&
      parsed.username === '' &&
      parsed.password === ''
    )
  } catch {
    return false
  }
}

function isValidImageFileName(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !exceedsCharacterLimit(value, LIMITS.fileName) &&
    IMAGE_FILE_NAME_PATTERN.test(value)
  )
}

function publicMediaUrl(workspaceId, mediaId, contentType) {
  const ext = IMAGE_EXTENSIONS[contentType]
  return `https://cdn.beresin.example/public/workspaces/${workspaceId}/media/${mediaId}${ext}`
}

export function storefrontProblem(status, code, pointer, detail) {
  const payload = {
    type: 'about:blank',
    code,
    status,
    title: PROBLEM_TITLES[code] ?? code,
  }
  if (detail !== undefined) payload.detail = detail
  if (pointer !== undefined) {
    payload.errors = [
      {
        message: detail ?? PROBLEM_TITLES[code] ?? code,
        pointer,
      },
    ]
  }
  return {
    ok: false,
    problem: payload,
    status,
  }
}

export function computeIntakeStatus(workspaceIntakeOpen, serviceIntakeOpen) {
  if (workspaceIntakeOpen && serviceIntakeOpen) {
    return {
      serviceIntakeOpen: true,
      submissionAvailable: true,
      unavailableReason: null,
      workspaceIntakeOpen: true,
    }
  }
  if (!workspaceIntakeOpen && serviceIntakeOpen) {
    return {
      serviceIntakeOpen: true,
      submissionAvailable: false,
      unavailableReason: 'workspace_intake_closed',
      workspaceIntakeOpen: false,
    }
  }
  if (workspaceIntakeOpen && !serviceIntakeOpen) {
    return {
      serviceIntakeOpen: false,
      submissionAvailable: false,
      unavailableReason: 'service_intake_closed',
      workspaceIntakeOpen: true,
    }
  }
  return {
    serviceIntakeOpen: false,
    submissionAvailable: false,
    unavailableReason: 'both_intakes_closed',
    workspaceIntakeOpen: false,
  }
}

function canonicalProfilePath(designerSlug) {
  return `/designers/${designerSlug}`
}

function canonicalServicePath(designerSlug, serviceSlug) {
  return `/designers/${designerSlug}/services/${serviceSlug}`
}

function projectPublicMedia(asset) {
  if (asset === null) return null
  return {
    altText: asset.altText,
    contentType: asset.contentType,
    fileName: asset.fileName,
    mediaId: asset.mediaId,
    sizeBytes: asset.sizeBytes,
    url: asset.url,
  }
}

function projectOwnerMedia(asset) {
  if (asset === null) return null
  return {
    ...projectPublicMedia(asset),
    attachedAt: asset.attachedAt,
  }
}

function projectPublicSample(sample) {
  return {
    altText: sample.altText,
    contentType: sample.contentType,
    fileName: sample.fileName,
    sampleId: sample.sampleId,
    sizeBytes: sample.sizeBytes,
    url: sample.url,
  }
}

function projectOwnerSample(sample) {
  return {
    ...projectPublicSample(sample),
    attachedAt: sample.attachedAt,
  }
}

function projectPublicResolvedTerms(resolvedTerms) {
  const { sourcePolicyRef: _omitted, ...publicTerms } = structuredClone(resolvedTerms)
  return publicTerms
}

function assignOptionalProfileFields(target, workspace) {
  if (workspace.publicLocation !== undefined && workspace.publicLocation !== null) {
    target.publicLocation = workspace.publicLocation
  }
  if (workspace.publicTimezone !== undefined && workspace.publicTimezone !== null) {
    target.publicTimezone = workspace.publicTimezone
  }
  return target
}

function projectOwnerWorkspaceProfile(workspace) {
  const profile = {
    avatar: projectOwnerMedia(workspace.avatar),
    biography: workspace.biography,
    canonicalProfilePath: canonicalProfilePath(workspace.designerSlug),
    designerSlug: workspace.designerSlug,
    profileRevision: workspace.profileRevision,
    publicDisplayName: workspace.publicDisplayName,
    published: workspace.published,
    updatedAt: workspace.updatedAt,
    workspaceId: workspace.workspaceId,
    workspaceIntakeOpen: workspace.workspaceIntakeOpen,
    portfolio: workspace.portfolio.map((item, position) => ({
      caption: item.caption,
      createdAt: item.createdAt,
      itemId: item.itemId,
      media: projectOwnerMedia(item.media),
      position,
      title: item.title,
      updatedAt: item.updatedAt,
    })),
    publicLinks: workspace.publicLinks.map(link => ({
      label: link.label,
      linkId: link.linkId,
      url: link.url,
    })),
    retiredSlugs: workspace.retiredSlugs.map(entry => ({
      retiredAt: entry.retiredAt,
      slug: entry.slug,
    })),
  }
  return assignOptionalProfileFields(profile, workspace)
}

function toOwnerServiceStorefrontState(workspace, service) {
  return {
    archivedAt: service.archivedAt,
    canonicalServicePath: canonicalServicePath(workspace.designerSlug, service.serviceSlug),
    lifecycleState: service.lifecycleState,
    published: service.published,
    samples: service.samples.map(projectOwnerSample),
    serviceId: service.serviceId,
    serviceIntakeOpen: service.serviceIntakeOpen,
    serviceRevision: service.serviceRevision,
    serviceSlug: service.serviceSlug,
    updatedAt: service.updatedAt,
    workspaceId: service.workspaceId,
    workspaceIntakeOpen: workspace.workspaceIntakeOpen,
    intakeStatus:
      service.archivedAt !== null
        ? null
        : computeIntakeStatus(workspace.workspaceIntakeOpen, service.serviceIntakeOpen),
  }
}

function checkAllowedKeys(obj, allowedKeys) {
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      return storefrontProblem(
        400,
        'invalid_request',
        `/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`,
        `Unknown or read-only field: ${key}`,
      )
    }
  }
  return null
}

function checkFieldType(body, key, expectedType, { nullable = false } = {}) {
  if (!Object.hasOwn(body, key)) return null
  if (nullable && body[key] === null) return null
  if (!TYPE_CHECKERS[expectedType](body[key])) {
    const suffix = nullable ? ' or null' : ''
    return storefrontProblem(
      400,
      'invalid_request',
      `/${key}`,
      `${key} must be a ${expectedType}${suffix}`,
    )
  }
  return null
}

function validateRevisionPatch(body, { allowedKeys, revisionKey, fieldSpecs }) {
  if (!isPlainObject(body)) {
    return storefrontProblem(400, 'invalid_request', '/', 'Request body must be an object')
  }
  const keys = Object.keys(body)
  if (keys.length === 0) {
    return storefrontProblem(400, 'invalid_request', '/', 'Patch body cannot be empty')
  }
  const extraErr = checkAllowedKeys(body, allowedKeys)
  if (extraErr) return extraErr
  if (keys.length === 1 && keys[0] === revisionKey) {
    return storefrontProblem(
      400,
      'invalid_request',
      '/',
      'Patch body must include at least one mutable field',
    )
  }
  if (Object.hasOwn(body, revisionKey) && !isPositiveSafeInteger(body[revisionKey])) {
    return storefrontProblem(
      400,
      'invalid_request',
      `/${revisionKey}`,
      `${revisionKey} must be a positive integer`,
    )
  }
  for (const spec of fieldSpecs) {
    const err = checkFieldType(body, spec.key, spec.type, { nullable: spec.nullable })
    if (err) return err
  }
  return null
}

function validateUploadMetadata({ contentType, fileName, sizeBytes }) {
  if (typeof fileName !== 'string') {
    return storefrontProblem(400, 'invalid_request', '/fileName', 'fileName must be a string')
  }
  if (typeof contentType !== 'string') {
    return storefrontProblem(400, 'invalid_request', '/contentType', 'contentType must be a string')
  }
  if (typeof sizeBytes !== 'number' || !Number.isInteger(sizeBytes)) {
    return storefrontProblem(400, 'invalid_request', '/sizeBytes', 'sizeBytes must be an integer')
  }
  if (!isValidImageFileName(fileName)) {
    return storefrontProblem(
      422,
      'invalid_public_media',
      '/fileName',
      'fileName contains forbidden characters or exceeds 255 code points',
    )
  }
  if (!ALLOWED_IMAGE_CONTENT_TYPES.has(contentType)) {
    return storefrontProblem(
      422,
      'invalid_public_media',
      '/contentType',
      'contentType must be image/png, image/jpeg, or image/webp',
    )
  }
  if (sizeBytes < 1 || sizeBytes > LIMITS.imageSizeBytes) {
    return storefrontProblem(
      422,
      'invalid_public_media',
      '/sizeBytes',
      'sizeBytes must be between 1 and 10000000',
    )
  }
  return null
}

function validateUploadRequestBody(body, allowedKeys) {
  if (!isPlainObject(body)) {
    return storefrontProblem(400, 'invalid_request', '/', 'Request body must be an object')
  }
  const extraErr = checkAllowedKeys(body, allowedKeys)
  if (extraErr) return extraErr
  for (const key of allowedKeys) {
    if (!Object.hasOwn(body, key) || body[key] === null) {
      return storefrontProblem(400, 'invalid_request', `/${key}`, `Missing or null ${key}`)
    }
  }
  return null
}

function validateAltText(altText, pointer, problemCode) {
  if (altText === undefined || altText === null) return null
  if (typeof altText !== 'string') {
    return storefrontProblem(400, 'invalid_request', pointer, 'altText must be a string or null')
  }
  if (!isNonBlankWithinLimit(altText, LIMITS.altText)) {
    return storefrontProblem(
      422,
      problemCode,
      pointer,
      'altText must be non-blank and at most 200 code points',
    )
  }
  return null
}

function checkOptionalUniqueUuid(value, seen, pointer, fieldName) {
  if (value === undefined) return null
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    return storefrontProblem(400, 'invalid_request', pointer, `Invalid ${fieldName}`)
  }
  if (seen.has(value)) {
    return storefrontProblem(
      422,
      'invalid_profile_configuration',
      pointer,
      `Duplicate ${fieldName}`,
    )
  }
  seen.add(value)
  return null
}

function createClock(startIso = '2027-02-01T09:00:00Z') {
  let cursorMs = Date.parse(startIso)
  return () => {
    const iso = new Date(cursorMs).toISOString().replace('.000Z', 'Z')
    cursorMs += 60_000
    return iso
  }
}

function createIdGenerator(prefix = '91000000') {
  let counter = 1
  return () => `${prefix}-0000-4000-8000-${String(counter++).padStart(12, '0')}`
}

function snapshotServiceRevision(service, publicDesignerName) {
  return {
    name: service.name,
    effectivePolicy: structuredClone(service.effectivePolicy),
    pricingBasis: structuredClone(service.pricingBasis),
    publicDesignerName,
    requestForm: structuredClone(service.requestForm),
    serviceAgentGuidance: service.serviceAgentGuidance,
    serviceId: service.serviceId,
    serviceRevision: service.serviceRevision,
    serviceSlug: service.serviceSlug,
    summary: service.summary,
    updatedAt: service.updatedAt,
  }
}

function checkEntryAllowedKeys(entry, allowedKeys, base) {
  const extraErr = checkAllowedKeys(entry, allowedKeys)
  if (!extraErr) return null
  return storefrontProblem(
    400,
    'invalid_request',
    `${base}${extraErr.problem.errors[0].pointer}`,
    extraErr.problem.detail,
  )
}

export function createReferenceStorefront({
  accounts = [],
  commissions = [],
  mediaUploads = [],
  nextId = createIdGenerator(),
  nextTimestamp = createClock(),
  proposalSnapshots = [],
  resolveLexicalDocument,
  services = [],
  validatePublicEstimateRequest,
  workspaces = [],
}) {
  if (typeof resolveLexicalDocument !== 'function') {
    throw new TypeError('createReferenceStorefront requires resolveLexicalDocument')
  }
  if (typeof validatePublicEstimateRequest !== 'function') {
    throw new TypeError('createReferenceStorefront requires validatePublicEstimateRequest')
  }

  const accountMap = new Map(structuredClone(accounts).map(entry => [entry.accountId, entry]))
  const workspaceMap = new Map(structuredClone(workspaces).map(entry => [entry.workspaceId, entry]))
  const serviceMap = new Map()
  for (const service of structuredClone(services)) {
    const workspace = workspaceMap.get(service.workspaceId)
    const ownerDisplayName = workspace?.publicDisplayName ?? ''
    const revisions = new Map()
    const history = Array.isArray(service.revisions) ? service.revisions : []
    for (const rev of history) {
      revisions.set(rev.serviceRevision, structuredClone(rev))
    }
    if (!revisions.has(service.serviceRevision)) {
      revisions.set(
        service.serviceRevision,
        snapshotServiceRevision(service, service.publicDesignerName ?? ownerDisplayName),
      )
    }
    serviceMap.set(service.serviceId, { ...service, revisions })
  }
  const uploadMap = new Map(structuredClone(mediaUploads).map(entry => [entry.mediaId, entry]))
  const commissionMap = new Map(
    structuredClone(commissions).map(entry => [entry.commissionId, entry]),
  )
  const proposalMap = new Map(
    structuredClone(proposalSnapshots).map(entry => [entry.proposalVersionId, entry]),
  )

  function findSlugOwner(slug) {
    for (const workspace of workspaceMap.values()) {
      if (workspace.designerSlug === slug) return workspace
      if (workspace.retiredSlugs.some(entry => entry.slug === slug)) return workspace
    }
    return null
  }

  function authorizeOwner(ctx, { requireCsrf = false } = {}) {
    if (!ctx?.session || typeof ctx.session.accountId !== 'string') {
      return { error: storefrontProblem(401, 'unauthorized') }
    }
    const account = accountMap.get(ctx.session.accountId)
    if (!account) {
      return { error: storefrontProblem(401, 'unauthorized') }
    }
    if (requireCsrf && ctx.csrfValid === false) {
      return {
        error: storefrontProblem(403, 'forbidden', undefined, 'Cross-site request rejected'),
      }
    }
    if (ctx.session.workspaceId !== undefined) {
      const target = workspaceMap.get(ctx.session.workspaceId)
      if (!target || target.ownerAccountId !== account.accountId) {
        return { error: storefrontProblem(403, 'forbidden') }
      }
      return { account, workspace: target }
    }
    for (const workspace of workspaceMap.values()) {
      if (workspace.ownerAccountId === account.accountId) {
        return { account, workspace }
      }
    }
    return { error: storefrontProblem(404, 'not_found') }
  }

  function findOwnedService(workspaceId, serviceId) {
    if (typeof serviceId !== 'string' || !UUID_PATTERN.test(serviceId)) {
      return { error: storefrontProblem(400, 'invalid_request', '/serviceId', 'Invalid serviceId') }
    }
    const service = serviceMap.get(serviceId)
    if (!service || service.workspaceId !== workspaceId) {
      return { error: storefrontProblem(404, 'not_found') }
    }
    return { service }
  }

  function verifyPublicUpload(mediaId, { pointer, purpose, serviceId, workspaceId }) {
    const upload = uploadMap.get(mediaId)
    if (!upload) {
      return { error: storefrontProblem(422, 'invalid_public_media', pointer, 'Upload not found') }
    }
    if (upload.privateKind !== undefined) {
      return {
        error: storefrontProblem(
          422,
          'invalid_public_media',
          pointer,
          'Private files cannot be public',
        ),
      }
    }
    if (upload.workspaceId !== workspaceId || upload.purpose !== purpose) {
      return {
        error: storefrontProblem(
          422,
          'invalid_public_media',
          pointer,
          'Upload is not valid for this target',
        ),
      }
    }
    if (serviceId !== undefined && upload.serviceId !== serviceId) {
      return {
        error: storefrontProblem(
          422,
          'invalid_public_media',
          pointer,
          'Upload belongs to another Service',
        ),
      }
    }
    if (upload.completed !== true) {
      return {
        error: storefrontProblem(
          422,
          'invalid_public_media',
          pointer,
          'Upload is not completed and verified',
        ),
      }
    }
    const metaError = validateUploadMetadata(upload)
    if (metaError) {
      return {
        error: storefrontProblem(422, 'invalid_public_media', pointer, metaError.problem.detail),
      }
    }
    return { upload }
  }

  function validateSinglePublicLink(entry, index, seenLinkIds) {
    const base = `/publicLinks/${index}`
    if (!isPlainObject(entry)) {
      return { error: storefrontProblem(400, 'invalid_request', base, 'Link must be an object') }
    }
    const extraErr = checkEntryAllowedKeys(entry, LINK_INPUT_KEYS, base)
    if (extraErr) return { error: extraErr }
    if (!Object.hasOwn(entry, 'label') || typeof entry.label !== 'string') {
      return {
        error: storefrontProblem(400, 'invalid_request', `${base}/label`, 'label must be a string'),
      }
    }
    if (!Object.hasOwn(entry, 'url') || typeof entry.url !== 'string') {
      return {
        error: storefrontProblem(400, 'invalid_request', `${base}/url`, 'url must be a string'),
      }
    }
    const idErr = checkOptionalUniqueUuid(entry.linkId, seenLinkIds, `${base}/linkId`, 'linkId')
    if (idErr) return { error: idErr }
    if (!isNonBlankWithinLimit(entry.label, LIMITS.linkLabel)) {
      return {
        error: storefrontProblem(
          422,
          'invalid_profile_configuration',
          `${base}/label`,
          'label must be non-blank and at most 80 code points',
        ),
      }
    }
    if (!isValidHttpsUrl(entry.url)) {
      return {
        error: storefrontProblem(
          422,
          'invalid_profile_configuration',
          `${base}/url`,
          'url must be a safe https:// URL of at most 512 code points',
        ),
      }
    }
    return { link: { label: entry.label, linkId: entry.linkId ?? null, url: entry.url } }
  }

  function validatePublicLinks(rawLinks) {
    if (!Array.isArray(rawLinks)) {
      return {
        error: storefrontProblem(
          400,
          'invalid_request',
          '/publicLinks',
          'publicLinks must be an array',
        ),
      }
    }
    if (rawLinks.length > LIMITS.publicLinks) {
      return {
        error: storefrontProblem(
          422,
          'invalid_profile_configuration',
          '/publicLinks',
          'At most 10 public links are allowed',
        ),
      }
    }
    const seenLinkIds = new Set()
    const links = []
    for (const [index, entry] of rawLinks.entries()) {
      const parsed = validateSinglePublicLink(entry, index, seenLinkIds)
      if (parsed.error) return parsed
      links.push(parsed.link)
    }
    return { links, usedIds: seenLinkIds }
  }

  function validateAvatarInput(rawAvatar, workspaceId) {
    if (rawAvatar === null) return { avatar: null }
    if (!isPlainObject(rawAvatar)) {
      return {
        error: storefrontProblem(
          400,
          'invalid_request',
          '/avatar',
          'avatar must be an object or null',
        ),
      }
    }
    const extraErr = checkEntryAllowedKeys(rawAvatar, AVATAR_INPUT_KEYS, '/avatar')
    if (extraErr) return { error: extraErr }
    if (typeof rawAvatar.mediaId !== 'string' || !UUID_PATTERN.test(rawAvatar.mediaId)) {
      return {
        error: storefrontProblem(400, 'invalid_request', '/avatar/mediaId', 'Invalid mediaId'),
      }
    }
    const altErr = validateAltText(
      rawAvatar.altText,
      '/avatar/altText',
      'invalid_profile_configuration',
    )
    if (altErr) return { error: altErr }
    const uploadResult = verifyPublicUpload(rawAvatar.mediaId, {
      pointer: '/avatar/mediaId',
      purpose: 'avatar',
      workspaceId,
    })
    if (uploadResult.error) return uploadResult
    return {
      avatar: {
        altText: rawAvatar.altText,
        hasAltText: Object.hasOwn(rawAvatar, 'altText'),
        upload: uploadResult.upload,
      },
    }
  }

  function validatePortfolioItemShape(entry, base) {
    if (!isPlainObject(entry)) {
      return storefrontProblem(400, 'invalid_request', base, 'Portfolio item must be an object')
    }
    const extraErr = checkEntryAllowedKeys(entry, PORTFOLIO_INPUT_KEYS, base)
    if (extraErr) return extraErr
    if (!Object.hasOwn(entry, 'title') || typeof entry.title !== 'string') {
      return storefrontProblem(400, 'invalid_request', `${base}/title`, 'title must be a string')
    }
    if (
      !Object.hasOwn(entry, 'caption') ||
      (entry.caption !== null && typeof entry.caption !== 'string')
    ) {
      return storefrontProblem(
        400,
        'invalid_request',
        `${base}/caption`,
        'caption must be a string or null',
      )
    }
    if (typeof entry.mediaId !== 'string' || !UUID_PATTERN.test(entry.mediaId)) {
      return storefrontProblem(400, 'invalid_request', `${base}/mediaId`, 'Invalid mediaId')
    }
    return null
  }

  function validateSinglePortfolioItem(entry, index, workspaceId, seenItemIds, seenMediaIds) {
    const base = `/portfolio/${index}`
    const shapeErr = validatePortfolioItemShape(entry, base)
    if (shapeErr) return { error: shapeErr }
    const idErr = checkOptionalUniqueUuid(entry.itemId, seenItemIds, `${base}/itemId`, 'itemId')
    if (idErr) return { error: idErr }
    if (!isNonBlankWithinLimit(entry.title, LIMITS.displayName)) {
      return {
        error: storefrontProblem(
          422,
          'invalid_profile_configuration',
          `${base}/title`,
          'title must be non-blank and at most 120 code points',
        ),
      }
    }
    if (entry.caption !== null && !isNonBlankWithinLimit(entry.caption, LIMITS.caption)) {
      return {
        error: storefrontProblem(
          422,
          'invalid_profile_configuration',
          `${base}/caption`,
          'caption must be non-blank and at most 500 code points',
        ),
      }
    }
    const altErr = validateAltText(
      entry.altText,
      `${base}/altText`,
      'invalid_profile_configuration',
    )
    if (altErr) return { error: altErr }
    if (seenMediaIds.has(entry.mediaId)) {
      return {
        error: storefrontProblem(
          422,
          'invalid_public_media',
          `${base}/mediaId`,
          'Duplicate mediaId in portfolio',
        ),
      }
    }
    seenMediaIds.add(entry.mediaId)
    const uploadResult = verifyPublicUpload(entry.mediaId, {
      pointer: `${base}/mediaId`,
      purpose: 'portfolio',
      workspaceId,
    })
    if (uploadResult.error) return uploadResult
    return {
      item: {
        altText: entry.altText,
        caption: entry.caption,
        hasAltText: Object.hasOwn(entry, 'altText'),
        itemId: entry.itemId ?? null,
        title: entry.title,
        upload: uploadResult.upload,
      },
    }
  }

  function validatePortfolioInput(rawPortfolio, workspaceId) {
    if (!Array.isArray(rawPortfolio)) {
      return {
        error: storefrontProblem(
          400,
          'invalid_request',
          '/portfolio',
          'portfolio must be an array',
        ),
      }
    }
    if (rawPortfolio.length > LIMITS.portfolioItems) {
      return {
        error: storefrontProblem(
          422,
          'invalid_profile_configuration',
          '/portfolio',
          'At most 24 portfolio items are allowed',
        ),
      }
    }
    const seenItemIds = new Set()
    const seenMediaIds = new Set()
    const items = []
    for (const [index, entry] of rawPortfolio.entries()) {
      const parsed = validateSinglePortfolioItem(
        entry,
        index,
        workspaceId,
        seenItemIds,
        seenMediaIds,
      )
      if (parsed.error) return parsed
      items.push(parsed.item)
    }
    return { items, usedIds: seenItemIds }
  }

  function prepareDisplayNameServiceUpdates(workspace, nextDisplayName) {
    const updates = []
    for (const service of serviceMap.values()) {
      if (service.workspaceId !== workspace.workspaceId || service.archivedAt !== null) continue
      const revisionError = checkRevisionIncrement(service.serviceRevision, 'serviceRevision')
      if (revisionError) return { error: revisionError }
      const nextRev = service.serviceRevision + 1
      const source = {
        baseEstimatedTurnaroundWorkingDays: service.pricingBasis.baseEstimatedTurnaroundWorkingDays,
        basePrice: service.pricingBasis.basePrice,
        includedRevisionCount: service.effectivePolicy.includedRevisionCount,
        publicDesignerName: nextDisplayName,
        serviceName: service.name,
      }
      const nextPolicyRef = { id: service.serviceId, kind: 'ServicePolicy', revision: nextRev }
      const resolved = resolveLexicalDocument(service.effectivePolicy.termsDocument, {
        basePtr: '/termsDocument',
        serviceRevision: nextRev,
        source,
        sourcePolicyRef: nextPolicyRef,
      })
      if (resolved.error) return { error: resolved.error }
      updates.push({
        nextDisplayName,
        nextPolicyRef,
        nextRev,
        resolvedTerms: resolved.value,
        service,
      })
    }
    return { updates }
  }

  function applyPreparedServiceUpdates(updates, now) {
    for (const { nextDisplayName, nextPolicyRef, nextRev, resolvedTerms, service } of updates) {
      service.serviceRevision = nextRev
      service.updatedAt = now
      service.pricingBasis.serviceRevision = nextRev
      service.pricingBasis.effectivePolicyRef = structuredClone(nextPolicyRef)
      service.requestForm.serviceRevision = nextRev
      service.effectivePolicy.effectivePolicyRef = structuredClone(nextPolicyRef)
      service.effectivePolicy.resolvedTerms = resolvedTerms
      service.revisions.set(nextRev, snapshotServiceRevision(service, nextDisplayName))
    }
  }

  const optionalProfileText = ['publicLocation', 'publicTimezone']

  function validateOptionalProfileText(body) {
    for (const key of optionalProfileText) {
      if (Object.hasOwn(body, key) && body[key] !== null && !isNonBlankString(body[key])) {
        return storefrontProblem(
          422,
          'invalid_profile_configuration',
          `/${key}`,
          `${key} must be non-blank`,
        )
      }
    }
    return null
  }

  function validateProfileDomainValues(workspace, body) {
    if (
      Object.hasOwn(body, 'expectedProfileRevision') &&
      body.expectedProfileRevision !== workspace.profileRevision
    ) {
      return storefrontProblem(
        409,
        'profile_revision_conflict',
        '/expectedProfileRevision',
        'Profile revision does not match the current revision',
      )
    }
    if (
      Object.hasOwn(body, 'publicDisplayName') &&
      !isNonBlankWithinLimit(body.publicDisplayName, LIMITS.displayName)
    ) {
      return storefrontProblem(
        422,
        'invalid_profile_configuration',
        '/publicDisplayName',
        'publicDisplayName must be non-blank and at most 120 code points',
      )
    }
    if (Object.hasOwn(body, 'designerSlug') && !isValidSlug(body.designerSlug)) {
      return storefrontProblem(
        422,
        'invalid_profile_configuration',
        '/designerSlug',
        'designerSlug must be lowercase kebab-case of at most 80 characters',
      )
    }
    if (
      Object.hasOwn(body, 'biography') &&
      body.biography !== null &&
      !isNonBlankWithinLimit(body.biography, LIMITS.biography)
    ) {
      return storefrontProblem(
        422,
        'invalid_profile_configuration',
        '/biography',
        'biography must be non-blank and at most 2000 code points',
      )
    }
    const textError = validateOptionalProfileText(body)
    if (textError) return textError
    if (Object.hasOwn(body, 'designerSlug')) {
      const owner = findSlugOwner(body.designerSlug)
      if (owner && owner.workspaceId !== workspace.workspaceId) {
        return storefrontProblem(
          409,
          'designer_slug_conflict',
          '/designerSlug',
          'That slug is already bound to another Workspace',
        )
      }
    }
    return null
  }

  function resolveNextAvatar(workspace, avatarPlan, now) {
    if (avatarPlan === undefined) return { changed: false, value: workspace.avatar }
    let nextAvatar = null
    if (avatarPlan.avatar !== null) {
      const upload = avatarPlan.avatar.upload
      const sameMedia = workspace.avatar?.mediaId === upload.mediaId
      const resolvedAltText = avatarPlan.avatar.hasAltText
        ? avatarPlan.avatar.altText
        : sameMedia
          ? workspace.avatar.altText
          : null
      nextAvatar = {
        altText: resolvedAltText,
        attachedAt: sameMedia ? workspace.avatar.attachedAt : now,
        contentType: upload.contentType,
        fileName: upload.fileName,
        mediaId: upload.mediaId,
        sizeBytes: upload.sizeBytes,
        url: upload.url,
      }
    }
    const prevKey = workspace.avatar
      ? { altText: workspace.avatar.altText, mediaId: workspace.avatar.mediaId }
      : null
    const nextKey = nextAvatar ? { altText: nextAvatar.altText, mediaId: nextAvatar.mediaId } : null
    return { changed: !isDeepStrictEqual(prevKey, nextKey), value: nextAvatar }
  }

  function allocateUniqueId(usedIds) {
    let id
    do {
      id = nextId()
    } while (usedIds.has(id))
    if (usedIds instanceof Set) usedIds.add(id)
    return id
  }

  function resolveNextPortfolio(workspace, portfolioPlan, now) {
    if (portfolioPlan === undefined) return { changed: false, value: workspace.portfolio }
    const existingById = new Map(workspace.portfolio.map(item => [item.itemId, item]))
    const existingByMediaId = new Map(workspace.portfolio.map(item => [item.media.mediaId, item]))
    const { items, usedIds } = portfolioPlan
    if (items.some(item => item.itemId === null)) {
      for (const id of existingById.keys()) usedIds.add(id)
    }
    const nextPortfolio = items.map((item, position) => {
      const existing = item.itemId
        ? existingById.get(item.itemId)
        : existingByMediaId.get(item.upload.mediaId)
      const sameMedia = existing?.media.mediaId === item.upload.mediaId
      const resolvedAltText = item.hasAltText
        ? item.altText
        : sameMedia
          ? existing.media.altText
          : null
      const itemChanged =
        !existing ||
        existing.title !== item.title ||
        existing.caption !== item.caption ||
        !sameMedia ||
        existing.media.altText !== resolvedAltText
      return {
        caption: item.caption,
        createdAt: existing ? existing.createdAt : now,
        itemId: item.itemId ?? allocateUniqueId(usedIds),
        position,
        title: item.title,
        updatedAt: itemChanged ? now : existing.updatedAt,
        media: {
          altText: resolvedAltText,
          attachedAt: sameMedia ? existing.media.attachedAt : now,
          contentType: item.upload.contentType,
          fileName: item.upload.fileName,
          mediaId: item.upload.mediaId,
          sizeBytes: item.upload.sizeBytes,
          url: item.upload.url,
        },
      }
    })
    const keyOf = items =>
      items.map(item => ({
        altText: item.media.altText,
        caption: item.caption,
        itemId: item.itemId,
        mediaId: item.media.mediaId,
        title: item.title,
      }))
    return {
      changed: !isDeepStrictEqual(keyOf(workspace.portfolio), keyOf(nextPortfolio)),
      value: nextPortfolio,
    }
  }

  function validateProfileAttachments(body, workspaceId) {
    const avatarPlan = Object.hasOwn(body, 'avatar')
      ? validateAvatarInput(body.avatar, workspaceId)
      : undefined
    if (avatarPlan?.error) return { error: avatarPlan.error }
    const linksPlan = Object.hasOwn(body, 'publicLinks')
      ? validatePublicLinks(body.publicLinks)
      : undefined
    if (linksPlan?.error) return { error: linksPlan.error }
    const portfolioPlan = Object.hasOwn(body, 'portfolio')
      ? validatePortfolioInput(body.portfolio, workspaceId)
      : undefined
    if (portfolioPlan?.error) return { error: portfolioPlan.error }
    return { avatarPlan, linksPlan, portfolioPlan }
  }

  function resolveNextLinks(workspace, linksPlan) {
    if (linksPlan === undefined) return { changed: false, value: workspace.publicLinks }
    const { links, usedIds } = linksPlan
    if (links.some(link => link.linkId === null)) {
      for (const link of workspace.publicLinks) usedIds.add(link.linkId)
    }
    const nextLinks = links.map(link => ({
      label: link.label,
      linkId: link.linkId ?? allocateUniqueId(usedIds),
      url: link.url,
    }))
    return { changed: !isDeepStrictEqual(workspace.publicLinks, nextLinks), value: nextLinks }
  }

  function fieldChanged(body, current, key) {
    return Object.hasOwn(body, key) && body[key] !== current[key]
  }

  function optionalProfileTextChanged(body, workspace, key) {
    return Object.hasOwn(body, key) && body[key] !== (workspace[key] ?? null)
  }

  function applyOptionalProfileText(workspace, body) {
    for (const key of optionalProfileText) {
      if (!optionalProfileTextChanged(body, workspace, key)) continue
      if (body[key] === null) delete workspace[key]
      else workspace[key] = body[key]
    }
  }

  function commitProfileMutation(workspace, body, plans, now) {
    const slugChanged = fieldChanged(body, workspace, 'designerSlug')
    const displayNameChanged = fieldChanged(body, workspace, 'publicDisplayName')
    const publishedChanged = fieldChanged(body, workspace, 'published')
    const intakeChanged = fieldChanged(body, workspace, 'workspaceIntakeOpen')
    const biographyChanged = fieldChanged(body, workspace, 'biography')
    const textChanged = optionalProfileText.some(key =>
      optionalProfileTextChanged(body, workspace, key),
    )
    const avatarUpdate = resolveNextAvatar(workspace, plans.avatarPlan, now)
    // A missing ID guarantees a collection change. Allocate only after preflight succeeds.
    const linksUpdate = plans.linksPlan?.links.some(link => link.linkId === null)
      ? null
      : resolveNextLinks(workspace, plans.linksPlan)
    const portfolioUpdate = plans.portfolioPlan?.items.some(item => item.itemId === null)
      ? null
      : resolveNextPortfolio(workspace, plans.portfolioPlan, now)

    const anyChanged =
      slugChanged ||
      displayNameChanged ||
      publishedChanged ||
      intakeChanged ||
      textChanged ||
      biographyChanged ||
      avatarUpdate.changed ||
      linksUpdate === null ||
      linksUpdate.changed ||
      portfolioUpdate === null ||
      portfolioUpdate.changed
    if (!anyChanged) return null

    const revisionError = checkRevisionIncrement(workspace.profileRevision, 'profileRevision')
    if (revisionError) return revisionError
    const prepared = displayNameChanged
      ? prepareDisplayNameServiceUpdates(workspace, body.publicDisplayName)
      : { updates: [] }
    if (prepared.error) return prepared.error
    const nextLinks = linksUpdate ?? resolveNextLinks(workspace, plans.linksPlan)
    const nextPortfolio =
      portfolioUpdate ?? resolveNextPortfolio(workspace, plans.portfolioPlan, now)

    if (slugChanged) {
      workspace.retiredSlugs.push({ retiredAt: now, slug: workspace.designerSlug })
      workspace.retiredSlugs = workspace.retiredSlugs.filter(
        entry => entry.slug !== body.designerSlug,
      )
      workspace.designerSlug = body.designerSlug
    }
    if (displayNameChanged) workspace.publicDisplayName = body.publicDisplayName
    if (publishedChanged) workspace.published = body.published
    if (intakeChanged) workspace.workspaceIntakeOpen = body.workspaceIntakeOpen
    if (biographyChanged) workspace.biography = body.biography
    if (textChanged) applyOptionalProfileText(workspace, body)
    if (avatarUpdate.changed) workspace.avatar = avatarUpdate.value
    if (nextLinks.changed) workspace.publicLinks = nextLinks.value
    if (nextPortfolio.changed) workspace.portfolio = nextPortfolio.value
    workspace.profileRevision += 1
    workspace.updatedAt = now
    applyPreparedServiceUpdates(prepared.updates, now)
    return null
  }

  function getWorkspaceProfile(ctx) {
    const auth = authorizeOwner(ctx)
    if (auth.error) return auth.error
    return { ok: true, result: projectOwnerWorkspaceProfile(auth.workspace), status: 200 }
  }

  function updateWorkspaceProfile(ctx, body) {
    const auth = authorizeOwner(ctx, { requireCsrf: true })
    if (auth.error) return auth.error
    const shapeErr = validateRevisionPatch(body, {
      allowedKeys: PROFILE_PATCH_KEYS,
      revisionKey: 'expectedProfileRevision',
      fieldSpecs: [
        { key: 'published', type: 'boolean' },
        { key: 'workspaceIntakeOpen', type: 'boolean' },
        { key: 'publicDisplayName', type: 'string' },
        { key: 'designerSlug', type: 'string' },
        { key: 'biography', type: 'string', nullable: true },
        { key: 'publicLocation', type: 'string', nullable: true },
        { key: 'publicTimezone', type: 'string', nullable: true },
      ],
    })
    const err = shapeErr ?? validateProfileDomainValues(auth.workspace, body)
    if (err) return err
    const plans = validateProfileAttachments(body, auth.workspace.workspaceId)
    if (plans.error) return plans.error
    const commitErr = commitProfileMutation(auth.workspace, body, plans, nextTimestamp())
    if (commitErr) return commitErr
    return { ok: true, result: projectOwnerWorkspaceProfile(auth.workspace), status: 200 }
  }

  function syncPublicDesignerNameFromDefaultPolicy(
    workspaceId,
    publicDesignerName,
    now = nextTimestamp(),
  ) {
    const workspace = workspaceMap.get(workspaceId)
    if (!workspace) return storefrontProblem(404, 'not_found')
    if (typeof publicDesignerName !== 'string') {
      return storefrontProblem(
        400,
        'invalid_request',
        '/publicDesignerName',
        'publicDesignerName must be a string',
      )
    }
    if (!isNonBlankWithinLimit(publicDesignerName, LIMITS.displayName)) {
      return storefrontProblem(
        422,
        'invalid_profile_configuration',
        '/publicDesignerName',
        'publicDesignerName must be non-blank and at most 120 code points',
      )
    }
    if (publicDesignerName === workspace.publicDisplayName) {
      return { ok: true, result: projectOwnerWorkspaceProfile(workspace), status: 200 }
    }
    const revisionError = checkRevisionIncrement(workspace.profileRevision, 'profileRevision')
    if (revisionError) return revisionError
    const prepared = prepareDisplayNameServiceUpdates(workspace, publicDesignerName)
    if (prepared.error) return prepared.error
    workspace.publicDisplayName = publicDesignerName
    workspace.profileRevision += 1
    workspace.updatedAt = now
    applyPreparedServiceUpdates(prepared.updates, now)
    return { ok: true, result: projectOwnerWorkspaceProfile(workspace), status: 200 }
  }

  function createWorkspaceProfileMediaUpload(ctx, body) {
    const auth = authorizeOwner(ctx, { requireCsrf: true })
    if (auth.error) return auth.error
    const shapeErr = validateUploadRequestBody(body, PROFILE_UPLOAD_KEYS)
    if (shapeErr) return shapeErr
    if (typeof body.purpose !== 'string') {
      return storefrontProblem(400, 'invalid_request', '/purpose', 'purpose must be a string')
    }
    if (!ALLOWED_PROFILE_MEDIA_PURPOSES.has(body.purpose)) {
      return storefrontProblem(
        422,
        'invalid_public_media',
        '/purpose',
        'purpose must be avatar or portfolio',
      )
    }
    const metaErr = validateUploadMetadata(body)
    if (metaErr) return metaErr

    const mediaId = allocateUniqueId(uploadMap)
    const expiresAt = nextTimestamp()
    uploadMap.set(mediaId, {
      completed: false,
      contentType: body.contentType,
      fileName: body.fileName,
      mediaId,
      purpose: body.purpose,
      sizeBytes: body.sizeBytes,
      storageKey: `private-object/${auth.workspace.workspaceId}/${mediaId}`,
      url: publicMediaUrl(auth.workspace.workspaceId, mediaId, body.contentType),
      workspaceId: auth.workspace.workspaceId,
    })
    return {
      ok: true,
      status: 201,
      result: {
        expiresAt,
        fileId: mediaId,
        url: `https://uploads.beresin.example/profile-media/${mediaId}`,
        headers: {
          'Content-Type': body.contentType,
          'x-beresin-upload-purpose': body.purpose,
        },
      },
    }
  }

  function completeUpload(mediaId) {
    const upload = uploadMap.get(mediaId)
    if (!upload) return storefrontProblem(404, 'not_found')
    upload.completed = true
    return { ok: true, result: { completed: true, mediaId }, status: 200 }
  }

  function getWorkspaceServiceStorefront(ctx, serviceId) {
    const auth = authorizeOwner(ctx)
    if (auth.error) return auth.error
    const found = findOwnedService(auth.workspace.workspaceId, serviceId)
    if (found.error) return found.error
    return {
      ok: true,
      result: toOwnerServiceStorefrontState(auth.workspace, found.service),
      status: 200,
    }
  }

  function validateSingleServiceSample(entry, index, workspaceId, serviceId, seenSampleIds) {
    const base = `/samples/${index}`
    if (!isPlainObject(entry)) {
      return {
        error: storefrontProblem(400, 'invalid_request', base, 'Sample entry must be an object'),
      }
    }
    const extraErr = checkEntryAllowedKeys(entry, SAMPLE_INPUT_KEYS, base)
    if (extraErr) return { error: extraErr }
    if (typeof entry.sampleId !== 'string' || !UUID_PATTERN.test(entry.sampleId)) {
      return {
        error: storefrontProblem(400, 'invalid_request', `${base}/sampleId`, 'Invalid sampleId'),
      }
    }
    if (seenSampleIds.has(entry.sampleId)) {
      return {
        error: storefrontProblem(
          422,
          'invalid_public_media',
          `${base}/sampleId`,
          'Duplicate sampleId',
        ),
      }
    }
    seenSampleIds.add(entry.sampleId)
    const altErr = validateAltText(entry.altText, `${base}/altText`, 'invalid_public_media')
    if (altErr) return { error: altErr }
    const uploadResult = verifyPublicUpload(entry.sampleId, {
      pointer: `${base}/sampleId`,
      purpose: 'service_sample',
      serviceId,
      workspaceId,
    })
    if (uploadResult.error) return uploadResult
    return {
      sample: {
        altText: entry.altText,
        hasAltText: Object.hasOwn(entry, 'altText'),
        upload: uploadResult.upload,
      },
    }
  }

  function validateServiceSamples(rawSamples, workspaceId, serviceId) {
    if (rawSamples.length > LIMITS.serviceSamples) {
      return {
        error: storefrontProblem(
          422,
          'invalid_public_media',
          '/samples',
          'At most 50 samples are allowed',
        ),
      }
    }
    const seenSampleIds = new Set()
    const samples = []
    for (const [index, entry] of rawSamples.entries()) {
      const parsed = validateSingleServiceSample(
        entry,
        index,
        workspaceId,
        serviceId,
        seenSampleIds,
      )
      if (parsed.error) return parsed
      samples.push(parsed.sample)
    }
    return { samples }
  }

  function resolveNextSamples(service, samplesPlan, now) {
    if (samplesPlan === undefined) return { changed: false, value: service.samples }
    const existingById = new Map(service.samples.map(sample => [sample.sampleId, sample]))
    const nextSamples = samplesPlan.samples.map(item => {
      const existing = existingById.get(item.upload.mediaId)
      const resolvedAltText = item.hasAltText ? item.altText : existing ? existing.altText : null
      return {
        altText: resolvedAltText,
        attachedAt: existing ? existing.attachedAt : now,
        contentType: item.upload.contentType,
        fileName: item.upload.fileName,
        sampleId: item.upload.mediaId,
        sizeBytes: item.upload.sizeBytes,
        url: item.upload.url,
      }
    })
    const keyOf = items => items.map(s => ({ altText: s.altText, sampleId: s.sampleId }))
    return {
      changed: !isDeepStrictEqual(keyOf(service.samples), keyOf(nextSamples)),
      value: nextSamples,
    }
  }

  function checkServiceStorefrontWritable(service, body) {
    if (service.archivedAt !== null) {
      return storefrontProblem(
        409,
        'service_archived',
        undefined,
        'Archived Services cannot be updated',
      )
    }
    if (
      Object.hasOwn(body, 'expectedServiceRevision') &&
      body.expectedServiceRevision !== service.serviceRevision
    ) {
      return storefrontProblem(
        409,
        'service_revision_conflict',
        '/expectedServiceRevision',
        'Service revision does not match the current revision',
      )
    }
    return null
  }

  function updateWorkspaceServiceStorefront(ctx, serviceId, body) {
    const auth = authorizeOwner(ctx, { requireCsrf: true })
    if (auth.error) return auth.error
    const found = findOwnedService(auth.workspace.workspaceId, serviceId)
    if (found.error) return found.error
    const service = found.service
    const shapeErr = validateRevisionPatch(body, {
      allowedKeys: SERVICE_STOREFRONT_PATCH_KEYS,
      revisionKey: 'expectedServiceRevision',
      fieldSpecs: [
        { key: 'published', type: 'boolean' },
        { key: 'serviceIntakeOpen', type: 'boolean' },
        { key: 'samples', type: 'array' },
      ],
    })
    const err = shapeErr ?? checkServiceStorefrontWritable(service, body)
    if (err) return err

    const samplesPlan = Object.hasOwn(body, 'samples')
      ? validateServiceSamples(body.samples, auth.workspace.workspaceId, service.serviceId)
      : undefined
    if (samplesPlan?.error) return samplesPlan.error

    const now = nextTimestamp()
    const publishedChanged = fieldChanged(body, service, 'published')
    const intakeChanged = fieldChanged(body, service, 'serviceIntakeOpen')
    const samplesUpdate = resolveNextSamples(service, samplesPlan, now)

    if (publishedChanged) {
      service.published = body.published
      service.lifecycleState = body.published ? 'published' : 'draft'
    }
    if (intakeChanged) service.serviceIntakeOpen = body.serviceIntakeOpen
    if (samplesUpdate.changed) service.samples = samplesUpdate.value
    if (publishedChanged || intakeChanged || samplesUpdate.changed) service.updatedAt = now
    return { ok: true, result: toOwnerServiceStorefrontState(auth.workspace, service), status: 200 }
  }

  function createWorkspaceServiceSampleUpload(ctx, serviceId, body) {
    const auth = authorizeOwner(ctx, { requireCsrf: true })
    if (auth.error) return auth.error
    const found = findOwnedService(auth.workspace.workspaceId, serviceId)
    if (found.error) return found.error
    const shapeErr = validateUploadRequestBody(body, SAMPLE_UPLOAD_KEYS)
    if (shapeErr) return shapeErr
    if (found.service.archivedAt !== null) {
      return storefrontProblem(
        409,
        'service_archived',
        undefined,
        'Archived Services cannot accept sample uploads',
      )
    }
    const metaErr = validateUploadMetadata(body)
    if (metaErr) return metaErr

    const sampleId = allocateUniqueId(uploadMap)
    const expiresAt = nextTimestamp()
    uploadMap.set(sampleId, {
      completed: false,
      contentType: body.contentType,
      fileName: body.fileName,
      mediaId: sampleId,
      purpose: 'service_sample',
      serviceId: found.service.serviceId,
      sizeBytes: body.sizeBytes,
      storageKey: `private-object/${auth.workspace.workspaceId}/${found.service.serviceId}/${sampleId}`,
      url: publicMediaUrl(auth.workspace.workspaceId, sampleId, body.contentType),
      workspaceId: auth.workspace.workspaceId,
    })
    return {
      ok: true,
      status: 201,
      result: {
        expiresAt,
        fileId: sampleId,
        url: `https://uploads.beresin.example/service-samples/${sampleId}`,
        headers: {
          'Content-Type': body.contentType,
          'x-beresin-upload-purpose': 'service_sample',
        },
      },
    }
  }

  function archiveWorkspaceService(ctx, serviceId) {
    const auth = authorizeOwner(ctx, { requireCsrf: true })
    if (auth.error) return auth.error
    const found = findOwnedService(auth.workspace.workspaceId, serviceId)
    if (found.error) return found.error

    const service = found.service
    if (service.archivedAt === null) {
      const now = nextTimestamp()
      service.lifecycleState = 'archived'
      service.published = false
      service.archivedAt = now
      service.updatedAt = now
    }
    return { ok: true, result: toOwnerServiceStorefrontState(auth.workspace, service), status: 200 }
  }

  function getPublicDesignerProfile(designerSlug) {
    if (!isValidSlug(designerSlug)) {
      return storefrontProblem(400, 'invalid_request', '/designerSlug', 'Invalid designerSlug')
    }
    const workspace = findSlugOwner(designerSlug)
    if (!workspace || !workspace.published) {
      return storefrontProblem(404, 'not_found')
    }
    const activeServices = []
    for (const service of serviceMap.values()) {
      if (service.workspaceId !== workspace.workspaceId) continue
      if (!service.published || service.archivedAt !== null) continue
      activeServices.push({
        name: service.name,
        baseEstimatedTurnaroundWorkingDays: service.pricingBasis.baseEstimatedTurnaroundWorkingDays,
        canonicalServicePath: canonicalServicePath(workspace.designerSlug, service.serviceSlug),
        intakeStatus: computeIntakeStatus(workspace.workspaceIntakeOpen, service.serviceIntakeOpen),
        samples: service.samples.map(projectPublicSample),
        serviceId: service.serviceId,
        serviceIntakeOpen: service.serviceIntakeOpen,
        serviceRevision: service.serviceRevision,
        serviceSlug: service.serviceSlug,
        startingPrice: structuredClone(service.pricingBasis.basePrice),
        summary: service.summary,
        effectivePolicySummary: {
          includedRevisionCount: service.effectivePolicy.includedRevisionCount,
          offeredUsageRights: service.effectivePolicy.offeredUsageRights,
        },
      })
    }
    const profile = {
      avatar: projectPublicMedia(workspace.avatar),
      biography: workspace.biography,
      designerSlug: workspace.designerSlug,
      publicDisplayName: workspace.publicDisplayName,
      services: activeServices,
      workspaceIntakeOpen: workspace.workspaceIntakeOpen,
      portfolio: workspace.portfolio.map(item => ({
        caption: item.caption,
        itemId: item.itemId,
        media: projectPublicMedia(item.media),
        title: item.title,
      })),
      publicLinks: workspace.publicLinks.map(link => ({
        label: link.label,
        linkId: link.linkId,
        url: link.url,
      })),
      slugResolution: {
        canonicalDesignerSlug: workspace.designerSlug,
        canonicalPath: canonicalProfilePath(workspace.designerSlug),
        destinationKind: 'designer_profile',
        requestedDesignerSlug: designerSlug,
        resolvedViaAlias: designerSlug !== workspace.designerSlug,
      },
    }
    return {
      ok: true,
      result: assignOptionalProfileFields(profile, workspace),
      status: 200,
    }
  }

  function getPublicServiceDetail(designerSlug, serviceSlug) {
    if (!isValidSlug(designerSlug)) {
      return storefrontProblem(400, 'invalid_request', '/designerSlug', 'Invalid designerSlug')
    }
    if (!isValidSlug(serviceSlug)) {
      return storefrontProblem(400, 'invalid_request', '/serviceSlug', 'Invalid serviceSlug')
    }
    const workspace = findSlugOwner(designerSlug)
    if (!workspace) return storefrontProblem(404, 'not_found')
    let matchedService = null
    for (const service of serviceMap.values()) {
      if (service.workspaceId === workspace.workspaceId && service.serviceSlug === serviceSlug) {
        matchedService = service
        break
      }
    }
    if (!matchedService || !matchedService.published || matchedService.archivedAt !== null) {
      return storefrontProblem(404, 'not_found')
    }
    const snapshot = matchedService.revisions.get(matchedService.serviceRevision)
    const canonicalPath = canonicalServicePath(workspace.designerSlug, matchedService.serviceSlug)
    return {
      ok: true,
      status: 200,
      result: {
        name: matchedService.name,
        designerSlug: workspace.designerSlug,
        pricingBasis: projectPublicBasis(matchedService.pricingBasis),
        publicDesignerName: snapshot.publicDesignerName,
        requestForm: structuredClone(matchedService.requestForm),
        samples: matchedService.samples.map(projectPublicSample),
        serviceId: matchedService.serviceId,
        serviceIntakeOpen: matchedService.serviceIntakeOpen,
        serviceRevision: matchedService.serviceRevision,
        serviceSlug: matchedService.serviceSlug,
        summary: matchedService.summary,
        workspaceIntakeOpen: workspace.workspaceIntakeOpen,
        designerProfile: {
          avatar: workspace.published ? projectPublicMedia(workspace.avatar) : null,
          designerSlug: workspace.designerSlug,
          profilePath: workspace.published ? canonicalProfilePath(workspace.designerSlug) : null,
          profilePublished: workspace.published,
          publicDisplayName: workspace.publicDisplayName,
        },
        effectivePolicy: {
          includedRevisionCount: matchedService.effectivePolicy.includedRevisionCount,
          offeredUsageRights: matchedService.effectivePolicy.offeredUsageRights,
          resolvedTerms: projectPublicResolvedTerms(matchedService.effectivePolicy.resolvedTerms),
        },
        intakeStatus: computeIntakeStatus(
          workspace.workspaceIntakeOpen,
          matchedService.serviceIntakeOpen,
        ),
        slugResolution: {
          canonicalDesignerSlug: workspace.designerSlug,
          canonicalPath,
          destinationKind: 'direct_service',
          requestedDesignerSlug: designerSlug,
          resolvedViaAlias: designerSlug !== workspace.designerSlug,
        },
      },
    }
  }

  function calculatePublicEstimate(designerSlug, serviceSlug, request) {
    const detail = getPublicServiceDetail(designerSlug, serviceSlug)
    if (!detail.ok) return detail
    if (!validatePublicEstimateRequest(request)) {
      return storefrontProblem(400, 'invalid_request')
    }
    const matchedService = serviceMap.get(detail.result.serviceId)
    return evaluatePricing({
      basis: matchedService.pricingBasis,
      currentCatalogRevision: matchedService.serviceRevision,
      path: 'public_estimate',
      request,
    })
  }

  function inspectState() {
    const servicesOut = []
    for (const service of serviceMap.values()) {
      servicesOut.push({
        ...structuredClone({ ...service, revisions: undefined }),
        revisions: Object.fromEntries(
          [...service.revisions.entries()].map(([rev, snap]) => [rev, structuredClone(snap)]),
        ),
      })
    }
    return {
      accounts: structuredClone([...accountMap.values()]),
      commissions: structuredClone([...commissionMap.values()]),
      proposalSnapshots: structuredClone([...proposalMap.values()]),
      services: servicesOut,
      workspaces: structuredClone([...workspaceMap.values()]),
    }
  }

  return {
    archiveWorkspaceService,
    calculatePublicEstimate,
    completeUpload,
    createWorkspaceProfileMediaUpload,
    createWorkspaceServiceSampleUpload,
    getPublicDesignerProfile,
    getPublicServiceDetail,
    getWorkspaceProfile,
    getWorkspaceServiceStorefront,
    inspectState,
    syncPublicDesignerNameFromDefaultPolicy,
    updateWorkspaceProfile,
    updateWorkspaceServiceStorefront,
  }
}
