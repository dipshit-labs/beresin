import { ISO_4217_MINOR_UNITS } from './iso-4217-minor-units.mjs'

const UUID_PATTERN = /^(?:urn:uuid:)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

/**
 * Checks whether `value` exceeds `limit` Unicode code points, matching JSON Schema string-length
 * semantics without allocating an array. Returns true as soon as the limit is exceeded.
 */
export function exceedsCharacterLimit(value, limit) {
  if (typeof value !== 'string') return false
  if (limit < 0) return true
  if (value.length <= limit) return false
  // Each Unicode code point occupies 1 or 2 UTF-16 code units, so length > limit * 2 always exceeds.
  if (value.length > limit * 2) return true
  let count = 0
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    // Skip the low surrogate when encountering a valid surrogate pair.
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) i++
    }
    count++
    if (count > limit) return true
  }
  return false
}

function escapeJsonPointerSegment(segment) {
  return String(segment).replaceAll('~', '~0').replaceAll('/', '~1')
}

function joinJsonPointer(basePtr, segment) {
  return `${basePtr}/${escapeJsonPointerSegment(segment)}`
}

function formatGroupedInteger(amount) {
  return String(amount).replace(/\B(?=(?:\d{3})+(?!\d))/g, ',')
}

function isSupportedIsoCurrency(currency) {
  return typeof currency === 'string' && Object.hasOwn(ISO_4217_MINOR_UNITS, currency)
}

function unsupportedCurrencyMessage(currency) {
  return `Unsupported or non-decimal currency code for ISO 4217 minor-unit formatting: ${String(currency)}`
}

function getCurrencyMinorUnits(currency) {
  if (!isSupportedIsoCurrency(currency)) {
    throw new RangeError(unsupportedCurrencyMessage(currency))
  }
  return ISO_4217_MINOR_UNITS[currency]
}

function formatMoney(money) {
  const minorUnits = getCurrencyMinorUnits(money?.currency)
  const amountBig = BigInt(money.amount)
  if (minorUnits === 0) return `${money.currency} ${formatGroupedInteger(amountBig)}`
  const divisor = 10n ** BigInt(minorUnits)
  const major = amountBig / divisor
  const minor = String(amountBig % divisor).padStart(minorUnits, '0')
  return `${money.currency} ${formatGroupedInteger(major)}.${minor}`
}

function formatDynamicFieldValue(field, source) {
  if (field === 'serviceName') return source.serviceName
  if (field === 'publicDesignerName') return source.publicDesignerName
  if (field === 'basePrice') return formatMoney(source.basePrice)
  if (field === 'estimatedTurnaroundWorkingDays') {
    const days = source.baseEstimatedTurnaroundWorkingDays
    return `${days} ${days === 1 ? 'Working Day' : 'Working Days'}`
  }
  if (field === 'includedRevisionCount') return String(source.includedRevisionCount)
  throw new Error(`Unsupported dynamic field: ${field}`)
}

function getAjvErrorPointer(err, basePtr) {
  let ptr = err.instancePath || ''
  if (err.keyword === 'required' && err.params?.missingProperty) {
    ptr = joinJsonPointer(ptr, err.params.missingProperty)
  } else if (err.keyword === 'additionalProperties' && err.params?.additionalProperty) {
    ptr = joinJsonPointer(ptr, err.params.additionalProperty)
  }
  return `${basePtr}${ptr}` || '/root'
}

function selectConcreteAjvError(errors, basePtr) {
  if (!Array.isArray(errors) || errors.length === 0) return null
  const errorRank = keyword => {
    if (keyword === 'oneOf' || keyword === 'anyOf' || keyword === 'if') return 3
    if (keyword === 'const') return 2
    if (keyword === 'required' || keyword === 'additionalProperties') return 1
    return 0
  }
  // Prefer leaf constraint violations over unrelated oneOf branch noise, then deepest pointer.
  let best = errors[0]
  let bestRank = errorRank(best.keyword)
  let bestDepth = getAjvErrorPointer(best, basePtr).split('/').length
  for (let i = 1; i < errors.length; i++) {
    const candidate = errors[i]
    const rank = errorRank(candidate.keyword)
    const depth = getAjvErrorPointer(candidate, basePtr).split('/').length
    if (rank < bestRank || (rank === bestRank && depth > bestDepth)) {
      best = candidate
      bestRank = rank
      bestDepth = depth
    }
  }
  return best
}

function isValidSafeHttpsUrl(rawUrl, pattern) {
  if (typeof rawUrl !== 'string' || !pattern.test(rawUrl)) return false
  try {
    const parsed = new URL(rawUrl)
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

function resolveInlineNode(node, values) {
  if (node.type === 'text') return { node: { ...node }, text: node.text }
  if (node.type === 'linebreak') return { node: { ...node }, text: '\n' }
  if (node.type === 'dynamic-field') {
    const renderedText = values[node.field]
    return {
      node: { type: 'resolved-dynamic-field', field: node.field, renderedText, version: 1 },
      text: renderedText,
    }
  }
  const children = []
  let text = ''
  for (const child of node.children) {
    const resolved = resolveInlineNode(child, values)
    children.push(resolved.node)
    text += resolved.text
  }
  return { node: { ...node, children }, text }
}

function resolveInlineSequence(children, values) {
  const nodes = []
  let text = ''
  for (const child of children) {
    const resolved = resolveInlineNode(child, values)
    nodes.push(resolved.node)
    text += resolved.text
  }
  return { nodes, text }
}

function resolveBlockNode(block, values) {
  if (block.type === 'paragraph' || block.type === 'heading') {
    const { nodes, text } = resolveInlineSequence(block.children, values)
    return { node: { ...block, children: nodes }, text }
  }
  const items = []
  const lines = []
  for (const [index, item] of block.children.entries()) {
    const { nodes, text } = resolveInlineSequence(item.children, values)
    items.push({ ...item, children: nodes })
    const prefix = block.listType === 'number' ? `${block.start + index}. ` : '- '
    lines.push(`${prefix}${text}`)
  }
  return { node: { ...block, children: items }, text: lines.join('\n') }
}

export function createLexicalTermsEvaluator({ lexicalTermsSchema, validateLexicalDoc, problem }) {
  const ALLOWED_DYNAMIC_FIELDS = new Set(lexicalTermsSchema.$defs.DynamicFieldKey.enum)
  const ALLOWED_TEXT_FORMATS = new Set(lexicalTermsSchema.$defs.TextFormatBitmask.enum)
  const ALLOWED_HEADING_TAGS = new Set(
    lexicalTermsSchema.$defs.LexicalHeadingNode.properties.tag.enum,
  )
  const ALLOWED_LINK_RELS = new Set(lexicalTermsSchema.$defs.LexicalLinkNode.properties.rel.enum)
  const ALLOWED_LINK_TARGETS = new Set(
    lexicalTermsSchema.$defs.LexicalLinkNode.properties.target.enum,
  )
  const ALLOWED_DIRECTIONS = new Set(lexicalTermsSchema.$defs.TextDirection.enum)
  const ALLOWED_BLOCK_FORMATS = new Set(lexicalTermsSchema.$defs.BlockElementFormat.enum)
  const BLOCK_INDENT_MIN = lexicalTermsSchema.$defs.BlockIndent.minimum
  const BLOCK_INDENT_MAX = lexicalTermsSchema.$defs.BlockIndent.maximum
  const TEXT_MAX_LENGTH = lexicalTermsSchema.$defs.SafeTextString.maxLength
  const LINK_TITLE_MAX = lexicalTermsSchema.$defs.SafeLinkTitle.oneOf[1].maxLength
  const MAX_RENDERED_PLAIN_TEXT_LEN =
    lexicalTermsSchema.$defs.ResolvedLexicalTermsDocument.properties.renderedPlainText.maxLength
  const FORBIDDEN_TEXT_PATTERN = new RegExp(lexicalTermsSchema.$defs.SafeTextString.not.pattern)
  const SAFE_HTTPS_PATTERN = new RegExp(lexicalTermsSchema.$defs.SafeHttpsUrl.pattern)
  const PLACEHOLDER_VALUES = Object.fromEntries([...ALLOWED_DYNAMIC_FIELDS].map(k => [k, 'X']))
  const URL_MAX_LENGTH = lexicalTermsSchema.$defs.SafeHttpsUrl.maxLength
  const keySet = defName => new Set(Object.keys(lexicalTermsSchema.$defs[defName].properties))
  const DOC_KEYS = keySet('LexicalTermsDocument')
  const ROOT_KEYS = keySet('LexicalRootNode')
  const PARAGRAPH_KEYS = keySet('LexicalParagraphNode')
  const HEADING_KEYS = keySet('LexicalHeadingNode')
  const BULLET_LIST_KEYS = keySet('LexicalBulletListNode')
  const NUMBER_LIST_KEYS = keySet('LexicalNumberListNode')
  const LIST_ITEM_KEYS = keySet('LexicalListItemNode')
  const LINK_KEYS = keySet('LexicalLinkNode')
  const TEXT_KEYS = keySet('LexicalTextNode')
  const LINEBREAK_KEYS = keySet('LexicalLinebreakNode')
  const ROOT_MAX_CHILDREN = lexicalTermsSchema.$defs.LexicalRootNode.properties.children.maxItems
  const PARAGRAPH_MAX_CHILDREN =
    lexicalTermsSchema.$defs.LexicalParagraphNode.properties.children.maxItems
  const HEADING_MAX_CHILDREN =
    lexicalTermsSchema.$defs.LexicalHeadingNode.properties.children.maxItems
  const BULLET_LIST_MAX_CHILDREN =
    lexicalTermsSchema.$defs.LexicalBulletListNode.properties.children.maxItems
  const NUMBER_LIST_MAX_CHILDREN =
    lexicalTermsSchema.$defs.LexicalNumberListNode.properties.children.maxItems
  const LIST_ITEM_MAX_CHILDREN =
    lexicalTermsSchema.$defs.LexicalListItemNode.properties.children.maxItems
  const LINK_MAX_CHILDREN = lexicalTermsSchema.$defs.LexicalLinkNode.properties.children.maxItems

  function validateExtraKeys(node, allowedKeys, ptr) {
    for (const key of Object.keys(node)) {
      if (!allowedKeys.has(key)) {
        return problem(422, 'invalid_terms_document', joinJsonPointer(ptr, key))
      }
    }
    return null
  }

  function computeResolvedFieldValues(source) {
    const values = {}
    for (const key of ALLOWED_DYNAMIC_FIELDS) {
      values[key] = formatDynamicFieldValue(key, source)
    }
    return values
  }

  function validateTextNode(node, ptr) {
    if (node.style !== '') return problem(422, 'invalid_terms_document', `${ptr}/style`)
    if (!ALLOWED_TEXT_FORMATS.has(node.format)) {
      return problem(422, 'invalid_terms_document', `${ptr}/format`)
    }
    if (
      typeof node.text !== 'string' ||
      node.text.length === 0 ||
      exceedsCharacterLimit(node.text, TEXT_MAX_LENGTH) ||
      FORBIDDEN_TEXT_PATTERN.test(node.text)
    ) {
      return problem(422, 'invalid_terms_document', `${ptr}/text`)
    }
    if (node.version !== 1 || node.detail !== 0 || node.mode !== 'normal') {
      return problem(422, 'invalid_terms_document', ptr)
    }
    return validateExtraKeys(node, TEXT_KEYS, ptr)
  }

  function validateDynamicFieldNode(node, ptr) {
    for (const key of Object.keys(node)) {
      if (key !== 'type' && key !== 'version' && key !== 'field') {
        return problem(422, 'unsupported_dynamic_field', joinJsonPointer(ptr, key))
      }
    }
    if (!ALLOWED_DYNAMIC_FIELDS.has(node.field)) {
      return problem(422, 'unsupported_dynamic_field', `${ptr}/field`)
    }
    if (node.version !== 1) return problem(422, 'invalid_terms_document', `${ptr}/version`)
    return null
  }

  function validateLinkTitle(title, ptr) {
    if (title === undefined || title === null) return null
    if (
      typeof title !== 'string' ||
      title.length === 0 ||
      exceedsCharacterLimit(title, LINK_TITLE_MAX) ||
      !/\S/.test(title) ||
      FORBIDDEN_TEXT_PATTERN.test(title)
    ) {
      return problem(422, 'invalid_terms_document', `${ptr}/title`)
    }
    return null
  }

  // Walks contiguous literal text across inline formatting and link boundaries.
  // Dynamic fields and linebreaks break the literal run without injecting their values.
  // SafeTextString.not.pattern contains only 2-character literal delimiter tokens, and
  // validateTextNode already checks each node individually, so only the previous trailing
  // character plus the next leading character can form a cross-boundary token.
  function validateContiguousLiteralRuns(children, ptr) {
    let prevChar = ''
    const checkChildren = nodes => {
      for (const child of nodes) {
        if (child?.type === 'text' && typeof child.text === 'string' && child.text.length > 0) {
          if (prevChar !== '' && FORBIDDEN_TEXT_PATTERN.test(prevChar + child.text[0])) {
            return problem(422, 'invalid_terms_document', `${ptr}/children`)
          }
          prevChar = child.text[child.text.length - 1]
        } else if (child?.type === 'link' && Array.isArray(child.children)) {
          const err = checkChildren(child.children)
          if (err) return err
        } else {
          prevChar = ''
        }
      }
      return null
    }
    return checkChildren(children)
  }

  function validateLinkChild(child, childPtr) {
    if (child?.type === 'text') return validateTextNode(child, childPtr)
    if (child?.type === 'dynamic-field') return validateDynamicFieldNode(child, childPtr)
    return problem(422, 'unsupported_lexical_node', childPtr)
  }

  function validateLinkNode(node, ptr) {
    if (node.version !== 1) return problem(422, 'invalid_terms_document', `${ptr}/version`)
    if (
      exceedsCharacterLimit(node.url, URL_MAX_LENGTH) ||
      !isValidSafeHttpsUrl(node.url, SAFE_HTTPS_PATTERN)
    ) {
      return problem(422, 'invalid_terms_document', `${ptr}/url`)
    }
    if (!ALLOWED_LINK_RELS.has(node.rel)) {
      return problem(422, 'invalid_terms_document', `${ptr}/rel`)
    }
    if (!ALLOWED_LINK_TARGETS.has(node.target)) {
      return problem(422, 'invalid_terms_document', `${ptr}/target`)
    }
    const titleErr = validateLinkTitle(node.title, ptr)
    if (titleErr) return titleErr
    if (!Array.isArray(node.children) || node.children.length === 0) {
      return problem(422, 'invalid_terms_document', `${ptr}/children`)
    }
    for (const [i, child] of node.children.entries()) {
      const err = validateLinkChild(child, `${ptr}/children/${i}`)
      if (err) return err
    }
    if (node.children.length > LINK_MAX_CHILDREN) {
      return problem(422, 'invalid_terms_document', `${ptr}/children`)
    }
    return (
      validateExtraKeys(node, LINK_KEYS, ptr) ?? validateContiguousLiteralRuns(node.children, ptr)
    )
  }

  function validateInlineNode(node, ptr) {
    if (!node || typeof node !== 'object') return problem(422, 'invalid_terms_document', ptr)
    if (node.type === 'text') return validateTextNode(node, ptr)
    if (node.type === 'linebreak') {
      if (node.version !== 1) return problem(422, 'invalid_terms_document', `${ptr}/version`)
      return validateExtraKeys(node, LINEBREAK_KEYS, ptr)
    }
    if (node.type === 'dynamic-field') return validateDynamicFieldNode(node, ptr)
    if (node.type === 'link') return validateLinkNode(node, ptr)
    return problem(422, 'unsupported_lexical_node', ptr)
  }

  function validateElementMeta(node, ptr) {
    if (node.version !== 1) return problem(422, 'invalid_terms_document', `${ptr}/version`)
    if (!ALLOWED_DIRECTIONS.has(node.direction)) {
      return problem(422, 'invalid_terms_document', `${ptr}/direction`)
    }
    if (!ALLOWED_BLOCK_FORMATS.has(node.format)) {
      return problem(422, 'invalid_terms_document', `${ptr}/format`)
    }
    if (
      !Number.isInteger(node.indent) ||
      node.indent < BLOCK_INDENT_MIN ||
      node.indent > BLOCK_INDENT_MAX
    ) {
      return problem(422, 'invalid_terms_document', `${ptr}/indent`)
    }
    return null
  }

  function recordBlockId(node, ptr, seenBlockIds) {
    if (
      typeof node.blockId !== 'string' ||
      !UUID_PATTERN.test(node.blockId) ||
      seenBlockIds.has(node.blockId)
    ) {
      return problem(422, 'invalid_terms_document', `${ptr}/blockId`)
    }
    seenBlockIds.add(node.blockId)
    return null
  }

  function validateInlineChildren(children, ptr, maxItems) {
    if (!Array.isArray(children) || children.length === 0) {
      return problem(422, 'invalid_terms_document', `${ptr}/children`)
    }
    for (const [i, child] of children.entries()) {
      const err = validateInlineNode(child, `${ptr}/children/${i}`)
      if (err) return err
    }
    if (children.length > maxItems) {
      return problem(422, 'invalid_terms_document', `${ptr}/children`)
    }
    return validateContiguousLiteralRuns(children, ptr)
  }

  function validateListHeader(node, ptr) {
    if (node.listType === 'bullet') {
      if (node.tag !== 'ul') return problem(422, 'invalid_terms_document', `${ptr}/tag`)
      return node.start === 1 ? null : problem(422, 'invalid_terms_document', `${ptr}/start`)
    }
    if (node.listType === 'number') {
      if (node.tag !== 'ol') return problem(422, 'invalid_terms_document', `${ptr}/tag`)
      const validStart =
        Number.isInteger(node.start) && node.start >= 1 && node.start <= Number.MAX_SAFE_INTEGER
      return validStart ? null : problem(422, 'invalid_terms_document', `${ptr}/start`)
    }
    return problem(422, 'invalid_terms_document', `${ptr}/listType`)
  }

  function validateListItem(item, itemPtr, seenBlockIds) {
    if (item?.type !== 'listitem') return problem(422, 'unsupported_lexical_node', itemPtr)
    if (!Number.isInteger(item.value) || item.value < 1 || item.value > Number.MAX_SAFE_INTEGER) {
      return problem(422, 'invalid_terms_document', `${itemPtr}/value`)
    }
    return (
      validateElementMeta(item, itemPtr) ??
      recordBlockId(item, itemPtr, seenBlockIds) ??
      validateInlineChildren(item.children, itemPtr, LIST_ITEM_MAX_CHILDREN) ??
      validateExtraKeys(item, LIST_ITEM_KEYS, itemPtr)
    )
  }

  function validateListBlock(node, ptr, seenBlockIds) {
    const headerErr = validateElementMeta(node, ptr) ?? validateListHeader(node, ptr)
    if (headerErr) return headerErr
    if (!Array.isArray(node.children) || node.children.length === 0) {
      return problem(422, 'invalid_terms_document', `${ptr}/children`)
    }
    for (const [i, item] of node.children.entries()) {
      const err = validateListItem(item, `${ptr}/children/${i}`, seenBlockIds)
      if (err) return err
    }
    const maxItems =
      node.listType === 'number' ? NUMBER_LIST_MAX_CHILDREN : BULLET_LIST_MAX_CHILDREN
    if (node.children.length > maxItems) {
      return problem(422, 'invalid_terms_document', `${ptr}/children`)
    }
    const allowedKeys = node.listType === 'number' ? NUMBER_LIST_KEYS : BULLET_LIST_KEYS
    return validateExtraKeys(node, allowedKeys, ptr)
  }

  function validateBlockNode(node, ptr, seenBlockIds) {
    if (!node || typeof node !== 'object') return problem(422, 'invalid_terms_document', ptr)
    if (node.type === 'paragraph') {
      return (
        validateElementMeta(node, ptr) ??
        recordBlockId(node, ptr, seenBlockIds) ??
        validateInlineChildren(node.children, ptr, PARAGRAPH_MAX_CHILDREN) ??
        validateExtraKeys(node, PARAGRAPH_KEYS, ptr)
      )
    }
    if (node.type === 'heading') {
      if (!ALLOWED_HEADING_TAGS.has(node.tag)) {
        return problem(422, 'invalid_terms_document', `${ptr}/tag`)
      }
      return (
        validateElementMeta(node, ptr) ??
        recordBlockId(node, ptr, seenBlockIds) ??
        validateInlineChildren(node.children, ptr, HEADING_MAX_CHILDREN) ??
        validateExtraKeys(node, HEADING_KEYS, ptr)
      )
    }
    if (node.type === 'list') return validateListBlock(node, ptr, seenBlockIds)
    return problem(422, 'unsupported_lexical_node', ptr)
  }

  function validateRootMeta(root, rootPtr) {
    if (root.version !== 1) return problem(422, 'invalid_terms_document', `${rootPtr}/version`)
    if (!ALLOWED_DIRECTIONS.has(root.direction)) {
      return problem(422, 'invalid_terms_document', `${rootPtr}/direction`)
    }
    if (root.format !== '') return problem(422, 'invalid_terms_document', `${rootPtr}/format`)
    if (root.indent !== 0) return problem(422, 'invalid_terms_document', `${rootPtr}/indent`)
    return null
  }

  function previewRenderedPlainText(doc) {
    return doc.root.children
      .map(block => resolveBlockNode(block, PLACEHOLDER_VALUES).text)
      .join('\n\n')
  }

  function validateLexicalDocument(doc, basePtr = '') {
    const rootPtr = `${basePtr}/root`
    if (!doc || typeof doc !== 'object' || doc.root?.type !== 'root') {
      return problem(422, 'invalid_terms_document', rootPtr)
    }
    const rootMetaErr = validateRootMeta(doc.root, rootPtr)
    if (rootMetaErr) return rootMetaErr
    const seenBlockIds = new Set()
    const children = doc.root.children
    if (!Array.isArray(children) || children.length === 0) {
      return problem(422, 'invalid_terms_document', `${rootPtr}/children`)
    }
    for (const [i, block] of children.entries()) {
      const err = validateBlockNode(block, `${rootPtr}/children/${i}`, seenBlockIds)
      if (err) return err
    }
    if (children.length > ROOT_MAX_CHILDREN) {
      return problem(422, 'invalid_terms_document', `${rootPtr}/children`)
    }
    const rootExtraErr = validateExtraKeys(doc.root, ROOT_KEYS, rootPtr)
    if (rootExtraErr) return rootExtraErr
    if (doc.schemaVersion !== 1) {
      return problem(422, 'invalid_terms_document', `${basePtr}/schemaVersion`)
    }
    if (doc.editor !== 'lexical') {
      return problem(422, 'invalid_terms_document', `${basePtr}/editor`)
    }
    const docExtraErr = validateExtraKeys(doc, DOC_KEYS, basePtr)
    if (docExtraErr) return docExtraErr
    if (!validateLexicalDoc(doc)) {
      const ajvErr = selectConcreteAjvError(validateLexicalDoc.errors, basePtr)
      const ptr = ajvErr ? getAjvErrorPointer(ajvErr, basePtr) : basePtr || '/root'
      return problem(422, 'invalid_terms_document', ptr)
    }
    const preview = previewRenderedPlainText(doc)
    if (
      preview.trim().length === 0 ||
      exceedsCharacterLimit(preview, MAX_RENDERED_PLAIN_TEXT_LEN)
    ) {
      return problem(422, 'invalid_terms_document', rootPtr)
    }
    return null
  }

  function resolveLexicalDocument(doc, { serviceRevision, source, sourcePolicyRef, basePtr = '' }) {
    const currency = source?.basePrice?.currency
    if (!isSupportedIsoCurrency(currency)) {
      return {
        error: problem(
          422,
          'invalid_terms_document',
          `${basePtr}/root`,
          unsupportedCurrencyMessage(currency),
        ),
      }
    }
    const resolvedFieldValues = computeResolvedFieldValues(source)
    const resolvedBlocks = []
    const blockTexts = []
    for (const block of doc.root.children) {
      const resolved = resolveBlockNode(block, resolvedFieldValues)
      resolvedBlocks.push(resolved.node)
      blockTexts.push(resolved.text)
    }
    const renderedPlainText = blockTexts.join('\n\n')
    if (
      renderedPlainText.trim().length === 0 ||
      exceedsCharacterLimit(renderedPlainText, MAX_RENDERED_PLAIN_TEXT_LEN)
    ) {
      return {
        error: problem(422, 'invalid_terms_document', `${basePtr}/root`),
      }
    }
    return {
      value: {
        editor: 'lexical',
        renderedPlainText,
        resolvedFieldValues,
        root: { ...doc.root, children: resolvedBlocks },
        schemaVersion: 1,
        serviceRevision,
        sourcePolicyRef: structuredClone(sourcePolicyRef),
      },
    }
  }

  return {
    formatDynamicFieldValue,
    resolveLexicalDocument,
    validateLexicalDocument,
  }
}
