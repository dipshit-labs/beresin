import type {
  DynamicFieldKey,
  LexicalBlockNode,
  LexicalDynamicFieldNode,
  LexicalInlineNode,
  LexicalListItemNode,
  LexicalTermsDocument,
  LexicalTextNode,
  Money,
  PublicResolvedLexicalTermsDocument,
  ResolvedDynamicFieldNode,
  ResolvedFieldValues,
  ResolvedLexicalBlockNode,
  ResolvedLexicalInlineNode,
  ResolvedLexicalTermsDocument,
  ServicePolicySourceRef,
  TextFormatBitmask,
} from '@/lib/api/service-authoring-v2'

import { formatCanonicalIsoMoney, isSupportedIsoCurrency } from './iso-4217'

export const DYNAMIC_FIELD_KEYS = [
  'serviceName',
  'basePrice',
  'estimatedTurnaroundWorkingDays',
  'includedRevisionCount',
  'publicDesignerName',
] as const

export const TEXT_FORMAT_BOLD = 1 as const
export const TEXT_FORMAT_ITALIC = 2 as const
export const TEXT_FORMAT_UNDERLINE = 8 as const

const UUID_PATTERN = /^(?:urn:uuid:)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const FORBIDDEN_EXPRESSION_PATTERN = /(\{\{|\}\}|\$\{|<\?|<%|\{%)/
const SAFE_HTTPS_URL_PATTERN =
  /^https:\/\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*(?::\d{1,5})?(?:[/?#]\S*)?$/

const ALLOWED_DYNAMIC_FIELD_SET = new Set<string>(DYNAMIC_FIELD_KEYS)
const ALLOWED_TEXT_FORMATS = new Set<number>([0, 1, 2, 3, 8, 9, 10, 11])
const ALLOWED_HEADING_TAGS = new Set<string>(['h2', 'h3', 'h4'])
const ALLOWED_LINK_RELS = new Set<string>(['noopener noreferrer', 'noreferrer'])
const ALLOWED_DIRECTIONS = new Set<string | null>(['ltr', 'rtl', null])
const ALLOWED_BLOCK_FORMATS = new Set<string>([
  '',
  'left',
  'start',
  'center',
  'right',
  'end',
  'justify',
])

const MAX_TEXT_CODE_POINTS = 2000
const MAX_LINK_TITLE_CODE_POINTS = 200
const MAX_URL_CODE_POINTS = 2048
const MAX_RENDERED_PLAIN_TEXT_CODE_POINTS = 40_000
const MAX_ROOT_CHILDREN = 200
const MAX_PARAGRAPH_CHILDREN = 200
const MAX_HEADING_CHILDREN = 100
const MAX_LIST_CHILDREN = 100
const MAX_LIST_ITEM_CHILDREN = 200
const MAX_LINK_CHILDREN = 50

const DOC_KEYS = new Set(['schemaVersion', 'editor', 'root'])
const ROOT_KEYS = new Set(['type', 'version', 'direction', 'format', 'indent', 'children'])
const PARAGRAPH_KEYS = new Set([
  'type',
  'version',
  'blockId',
  'direction',
  'format',
  'indent',
  'children',
])
const HEADING_KEYS = new Set([
  'type',
  'version',
  'blockId',
  'tag',
  'direction',
  'format',
  'indent',
  'children',
])
const LIST_KEYS = new Set([
  'type',
  'version',
  'listType',
  'tag',
  'start',
  'direction',
  'format',
  'indent',
  'children',
])
const LIST_ITEM_KEYS = new Set([
  'type',
  'version',
  'blockId',
  'value',
  'direction',
  'format',
  'indent',
  'children',
])
const LINK_KEYS = new Set(['type', 'version', 'url', 'rel', 'target', 'title', 'children'])
const TEXT_KEYS = new Set(['type', 'version', 'text', 'format', 'style', 'detail', 'mode'])
const LINEBREAK_KEYS = new Set(['type', 'version'])

export interface DynamicFieldMeta {
  readonly key: DynamicFieldKey
  readonly label: string
  readonly sampleHint: string
}

export const DYNAMIC_FIELD_CATALOG: readonly DynamicFieldMeta[] = [
  { key: 'serviceName', label: 'Nama layanan', sampleHint: 'Nama resmi paket layanan' },
  { key: 'basePrice', label: 'Harga dasar', sampleHint: 'Format ISO 4217 mata uang ruang kerja' },
  {
    key: 'estimatedTurnaroundWorkingDays',
    label: 'Estimasi hari kerja',
    sampleHint: 'Durasi pengerjaan awal',
  },
  {
    key: 'includedRevisionCount',
    label: 'Jumlah revisi',
    sampleHint: 'Jumlah revisi yang termasuk',
  },
  {
    key: 'publicDesignerName',
    label: 'Nama publik desainer',
    sampleHint: 'Nama studio atau desainer di halaman klien',
  },
]

export interface LexicalValidationError {
  readonly code: 'invalid_terms_document' | 'unsupported_dynamic_field' | 'unsupported_lexical_node'
  readonly message: string
  readonly pointer: string
}

export interface DynamicFieldResolutionSource {
  readonly baseEstimatedTurnaroundWorkingDays: number
  readonly basePrice: Money
  readonly includedRevisionCount: number
  readonly publicDesignerName: string
  readonly serviceName: string
}

export function exceedsCodePointLimit(value: string, limit: number): boolean {
  if (limit < 0) return true
  if (value.length <= limit) return false
  if (value.length > limit * 2) return true
  let count = 0
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) i++
    }
    count++
    if (count > limit) return true
  }
  return false
}

export function createBlockUuid(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID()
  }
  const hex = '0123456789abcdef'
  return Array.from({ length: 36 }, (_, i) => {
    if (i === 8 || i === 13 || i === 18 || i === 23) return '-'
    if (i === 14) return '4'
    if (i === 19) return '8'
    return hex[Math.floor(Math.random() * 16)] ?? '0'
  }).join('')
}

function escapePointerSegment(segment: string): string {
  return segment.replaceAll('~', '~0').replaceAll('/', '~1')
}

function joinPointer(base: string, segment: string): string {
  return `${base}/${escapePointerSegment(segment)}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isValidSafeHttpsUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false
  if (exceedsCodePointLimit(rawUrl, MAX_URL_CODE_POINTS)) return false
  if (!SAFE_HTTPS_URL_PATTERN.test(rawUrl)) return false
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

function validateExtraKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  ptr: string,
): LexicalValidationError | null {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      return {
        code: 'invalid_terms_document',
        message: `Properti "${key}" tidak diizinkan dalam dokumen ketentuan.`,
        pointer: joinPointer(ptr, key),
      }
    }
  }
  return null
}

function validateTextNode(
  node: Record<string, unknown>,
  ptr: string,
): LexicalValidationError | null {
  if (node.style !== '') {
    return {
      code: 'invalid_terms_document',
      message: 'Gaya CSS inline tidak diizinkan pada teks ketentuan.',
      pointer: `${ptr}/style`,
    }
  }
  if (typeof node.format !== 'number' || !ALLOWED_TEXT_FORMATS.has(node.format)) {
    return {
      code: 'invalid_terms_document',
      message: 'Format teks hanya mendukung tebal, miring, dan garis bawah.',
      pointer: `${ptr}/format`,
    }
  }
  if (
    typeof node.text !== 'string' ||
    node.text.length === 0 ||
    exceedsCodePointLimit(node.text, MAX_TEXT_CODE_POINTS)
  ) {
    return {
      code: 'invalid_terms_document',
      message: 'Segmen teks tidak boleh kosong dan maksimal 2.000 karakter.',
      pointer: `${ptr}/text`,
    }
  }
  if (FORBIDDEN_EXPRESSION_PATTERN.test(node.text)) {
    return {
      code: 'invalid_terms_document',
      message: 'Sintaks ekspresi mentah tidak didukung. Gunakan tombol 5 field dinamis resmi.',
      pointer: `${ptr}/text`,
    }
  }
  if (node.version !== 1 || node.detail !== 0 || node.mode !== 'normal') {
    return {
      code: 'invalid_terms_document',
      message: 'Format internal segmen teks ketentuan tidak valid.',
      pointer: ptr,
    }
  }
  return validateExtraKeys(node, TEXT_KEYS, ptr)
}

function validateDynamicFieldNode(
  node: Record<string, unknown>,
  ptr: string,
): LexicalValidationError | null {
  for (const key of Object.keys(node)) {
    if (key !== 'type' && key !== 'version' && key !== 'field') {
      return {
        code: 'unsupported_dynamic_field',
        message: `Properti tambahan "${key}" tidak diizinkan pada field dinamis.`,
        pointer: joinPointer(ptr, key),
      }
    }
  }
  if (typeof node.field !== 'string' || !ALLOWED_DYNAMIC_FIELD_SET.has(node.field)) {
    return {
      code: 'unsupported_dynamic_field',
      message: `Field dinamis "${String(node.field ?? '')}" belum didukung. Pilih salah satu dari 5 field resmi.`,
      pointer: `${ptr}/field`,
    }
  }
  if (node.version !== 1) {
    return {
      code: 'invalid_terms_document',
      message: 'Versi node field dinamis harus 1.',
      pointer: `${ptr}/version`,
    }
  }
  return null
}

function validateContiguousLiteralRuns(
  children: readonly unknown[],
  ptr: string,
): LexicalValidationError | null {
  let prevChar = ''
  const walk = (nodes: readonly unknown[]): LexicalValidationError | null => {
    for (const child of nodes) {
      if (
        isRecord(child) &&
        child.type === 'text' &&
        typeof child.text === 'string' &&
        child.text.length > 0
      ) {
        if (prevChar !== '' && FORBIDDEN_EXPRESSION_PATTERN.test(prevChar + child.text[0])) {
          return {
            code: 'invalid_terms_document',
            pointer: `${ptr}/children`,
            message:
              'Ekspresi terpisah lintas format atau tautan tidak diizinkan. Gunakan 5 field dinamis resmi.',
          }
        }
        prevChar = child.text.at(-1) ?? ''
      } else if (isRecord(child) && child.type === 'link' && Array.isArray(child.children)) {
        const err = walk(child.children)
        if (err) return err
      } else {
        prevChar = ''
      }
    }
    return null
  }
  return walk(children)
}

function validateLinkTitle(title: unknown, ptr: string): LexicalValidationError | null {
  if (title === undefined || title === null) return null
  if (
    typeof title !== 'string' ||
    title.length === 0 ||
    exceedsCodePointLimit(title, MAX_LINK_TITLE_CODE_POINTS) ||
    !/\S/.test(title) ||
    FORBIDDEN_EXPRESSION_PATTERN.test(title)
  ) {
    return {
      code: 'invalid_terms_document',
      message: 'Judul tautan tidak boleh kosong atau berisi sintaks ekspresi.',
      pointer: `${ptr}/title`,
    }
  }
  return null
}

function validateLinkChild(child: unknown, childPtr: string): LexicalValidationError | null {
  if (!isRecord(child)) {
    return {
      code: 'invalid_terms_document',
      message: 'Isi tautan tidak valid.',
      pointer: childPtr,
    }
  }
  if (child.type === 'text') return validateTextNode(child, childPtr)
  if (child.type === 'dynamic-field') return validateDynamicFieldNode(child, childPtr)
  return {
    code: 'unsupported_lexical_node',
    message: `Node "${String(child.type ?? '')}" tidak diizinkan di dalam tautan.`,
    pointer: childPtr,
  }
}

function validateLinkChildren(children: unknown, ptr: string): LexicalValidationError | null {
  if (!Array.isArray(children) || children.length === 0) {
    return {
      code: 'invalid_terms_document',
      message: 'Tautan wajib memiliki teks atau field dinamis.',
      pointer: `${ptr}/children`,
    }
  }
  for (let i = 0; i < children.length; i++) {
    const err = validateLinkChild(children[i], `${ptr}/children/${i}`)
    if (err) return err
  }
  if (children.length > MAX_LINK_CHILDREN) {
    return {
      code: 'invalid_terms_document',
      message: 'Jumlah segmen di dalam tautan melebihi batas maksimal 50.',
      pointer: `${ptr}/children`,
    }
  }
  return validateContiguousLiteralRuns(children, ptr)
}

function validateLinkNode(
  node: Record<string, unknown>,
  ptr: string,
): LexicalValidationError | null {
  if (node.version !== 1) {
    return {
      code: 'invalid_terms_document',
      message: 'Versi node tautan harus 1.',
      pointer: `${ptr}/version`,
    }
  }
  if (!isValidSafeHttpsUrl(node.url)) {
    return {
      code: 'invalid_terms_document',
      message: 'Tautan wajib memakai https:// dengan host valid tanpa kredensial atau spasi.',
      pointer: `${ptr}/url`,
    }
  }
  if (typeof node.rel !== 'string' || !ALLOWED_LINK_RELS.has(node.rel)) {
    return {
      code: 'invalid_terms_document',
      message: 'Atribut rel tautan harus "noopener noreferrer" atau "noreferrer".',
      pointer: `${ptr}/rel`,
    }
  }
  if (node.target !== '_blank' && node.target !== null) {
    return {
      code: 'invalid_terms_document',
      message: 'Atribut target tautan hanya boleh "_blank" atau null.',
      pointer: `${ptr}/target`,
    }
  }
  return (
    validateLinkTitle(node.title, ptr) ??
    validateLinkChildren(node.children, ptr) ??
    validateExtraKeys(node, LINK_KEYS, ptr)
  )
}

function validateInlineNode(node: unknown, ptr: string): LexicalValidationError | null {
  if (!isRecord(node)) {
    return {
      code: 'invalid_terms_document',
      message: 'Node teks inline tidak valid.',
      pointer: ptr,
    }
  }
  if (node.type === 'text') return validateTextNode(node, ptr)
  if (node.type === 'linebreak') {
    if (node.version !== 1) {
      return {
        code: 'invalid_terms_document',
        message: 'Versi linebreak harus 1.',
        pointer: `${ptr}/version`,
      }
    }
    return validateExtraKeys(node, LINEBREAK_KEYS, ptr)
  }
  if (node.type === 'dynamic-field') return validateDynamicFieldNode(node, ptr)
  if (node.type === 'link') return validateLinkNode(node, ptr)
  return {
    code: 'unsupported_lexical_node',
    message: `Jenis elemen "${String(node.type ?? '')}" tidak didukung dalam dokumen ketentuan.`,
    pointer: ptr,
  }
}

function validateElementMeta(
  node: Record<string, unknown>,
  ptr: string,
): LexicalValidationError | null {
  if (node.version !== 1) {
    return {
      code: 'invalid_terms_document',
      message: 'Versi blok harus 1.',
      pointer: `${ptr}/version`,
    }
  }
  if (
    (typeof node.direction !== 'string' && node.direction !== null) ||
    !ALLOWED_DIRECTIONS.has(node.direction)
  ) {
    return {
      code: 'invalid_terms_document',
      message: 'Arah teks blok tidak valid.',
      pointer: `${ptr}/direction`,
    }
  }
  if (typeof node.format !== 'string' || !ALLOWED_BLOCK_FORMATS.has(node.format)) {
    return {
      code: 'invalid_terms_document',
      message: 'Perataan blok tidak valid.',
      pointer: `${ptr}/format`,
    }
  }
  if (
    typeof node.indent !== 'number' ||
    !Number.isInteger(node.indent) ||
    node.indent < 0 ||
    node.indent > 4
  ) {
    return {
      code: 'invalid_terms_document',
      message: 'Indentasi blok harus bilangan bulat antara 0 sampai 4.',
      pointer: `${ptr}/indent`,
    }
  }
  return null
}

function recordBlockId(
  node: Record<string, unknown>,
  ptr: string,
  seen: Set<string>,
): LexicalValidationError | null {
  if (
    typeof node.blockId !== 'string' ||
    !UUID_PATTERN.test(node.blockId) ||
    seen.has(node.blockId)
  ) {
    return {
      code: 'invalid_terms_document',
      message: 'Setiap blok ketentuan harus memiliki penanda blok yang unik.',
      pointer: `${ptr}/blockId`,
    }
  }
  seen.add(node.blockId)
  return null
}

function validateInlineChildren(
  children: unknown,
  ptr: string,
  maxItems: number,
): LexicalValidationError | null {
  if (!Array.isArray(children) || children.length === 0) {
    return {
      code: 'invalid_terms_document',
      message: 'Blok ketentuan tidak boleh kosong.',
      pointer: `${ptr}/children`,
    }
  }
  for (let i = 0; i < children.length; i++) {
    const err = validateInlineNode(children[i], `${ptr}/children/${i}`)
    if (err) return err
  }
  if (children.length > maxItems) {
    return {
      code: 'invalid_terms_document',
      message: `Jumlah elemen dalam satu blok melebihi batas maksimal ${maxItems}.`,
      pointer: `${ptr}/children`,
    }
  }
  return validateContiguousLiteralRuns(children, ptr)
}

function validateListHeader(
  node: Record<string, unknown>,
  ptr: string,
): LexicalValidationError | null {
  if (node.listType === 'bullet') {
    if (node.tag !== 'ul') {
      return {
        code: 'invalid_terms_document',
        message: 'Daftar poin wajib menggunakan tag ul.',
        pointer: `${ptr}/tag`,
      }
    }
    return node.start === 1
      ? null
      : {
          code: 'invalid_terms_document',
          message: 'Daftar poin wajib dimulai dari 1.',
          pointer: `${ptr}/start`,
        }
  }
  if (node.listType === 'number') {
    if (node.tag !== 'ol') {
      return {
        code: 'invalid_terms_document',
        message: 'Daftar bernomor wajib menggunakan tag ol.',
        pointer: `${ptr}/tag`,
      }
    }
    const validStart =
      typeof node.start === 'number' &&
      Number.isInteger(node.start) &&
      node.start >= 1 &&
      node.start <= Number.MAX_SAFE_INTEGER
    return validStart
      ? null
      : {
          code: 'invalid_terms_document',
          message: 'Nomor awal daftar harus bilangan bulat positif.',
          pointer: `${ptr}/start`,
        }
  }
  return {
    code: 'invalid_terms_document',
    message: 'Jenis daftar hanya mendukung bullet atau number.',
    pointer: `${ptr}/listType`,
  }
}

function validateListItem(
  item: unknown,
  itemPtr: string,
  seenBlockIds: Set<string>,
): LexicalValidationError | null {
  if (!isRecord(item) || item.type !== 'listitem') {
    return {
      code: 'unsupported_lexical_node',
      message: 'Isi daftar hanya boleh berupa butir daftar yang valid.',
      pointer: itemPtr,
    }
  }
  if (
    typeof item.value !== 'number' ||
    !Number.isInteger(item.value) ||
    item.value < 1 ||
    item.value > Number.MAX_SAFE_INTEGER
  ) {
    return {
      code: 'invalid_terms_document',
      message: 'Nilai nomor butir daftar harus bilangan bulat positif.',
      pointer: `${itemPtr}/value`,
    }
  }
  return (
    validateElementMeta(item, itemPtr) ??
    recordBlockId(item, itemPtr, seenBlockIds) ??
    validateInlineChildren(item.children, itemPtr, MAX_LIST_ITEM_CHILDREN) ??
    validateExtraKeys(item, LIST_ITEM_KEYS, itemPtr)
  )
}

function validateListBlock(
  node: Record<string, unknown>,
  ptr: string,
  seenBlockIds: Set<string>,
): LexicalValidationError | null {
  const headerErr = validateElementMeta(node, ptr) ?? validateListHeader(node, ptr)
  if (headerErr) return headerErr
  if (!Array.isArray(node.children) || node.children.length === 0) {
    return {
      code: 'invalid_terms_document',
      message: 'Daftar wajib memiliki minimal satu butir.',
      pointer: `${ptr}/children`,
    }
  }
  for (let i = 0; i < node.children.length; i++) {
    const err = validateListItem(node.children[i], `${ptr}/children/${i}`, seenBlockIds)
    if (err) return err
  }
  if (node.children.length > MAX_LIST_CHILDREN) {
    return {
      code: 'invalid_terms_document',
      message: 'Jumlah butir dalam satu daftar melebihi batas maksimal 100.',
      pointer: `${ptr}/children`,
    }
  }
  return validateExtraKeys(node, LIST_KEYS, ptr)
}

function validateBlockNode(
  node: unknown,
  ptr: string,
  seenBlockIds: Set<string>,
): LexicalValidationError | null {
  if (!isRecord(node)) {
    return {
      code: 'invalid_terms_document',
      message: 'Blok ketentuan tidak valid.',
      pointer: ptr,
    }
  }
  if (node.type === 'paragraph') {
    return (
      validateElementMeta(node, ptr) ??
      recordBlockId(node, ptr, seenBlockIds) ??
      validateInlineChildren(node.children, ptr, MAX_PARAGRAPH_CHILDREN) ??
      validateExtraKeys(node, PARAGRAPH_KEYS, ptr)
    )
  }
  if (node.type === 'heading') {
    if (typeof node.tag !== 'string' || !ALLOWED_HEADING_TAGS.has(node.tag)) {
      return {
        code: 'invalid_terms_document',
        message: 'Subjudul hanya mendukung H2, H3, atau H4.',
        pointer: `${ptr}/tag`,
      }
    }
    return (
      validateElementMeta(node, ptr) ??
      recordBlockId(node, ptr, seenBlockIds) ??
      validateInlineChildren(node.children, ptr, MAX_HEADING_CHILDREN) ??
      validateExtraKeys(node, HEADING_KEYS, ptr)
    )
  }
  if (node.type === 'list') {
    return validateListBlock(node, ptr, seenBlockIds)
  }
  return {
    code: 'unsupported_lexical_node',
    message: `Jenis blok "${String(node.type ?? '')}" tidak didukung dalam dokumen ketentuan.`,
    pointer: ptr,
  }
}

function validateRootMeta(
  root: Record<string, unknown>,
  rootPtr: string,
): LexicalValidationError | null {
  if (root.version !== 1) {
    return {
      code: 'invalid_terms_document',
      message: 'Versi struktur dokumen ketentuan tidak didukung.',
      pointer: `${rootPtr}/version`,
    }
  }
  if (
    (typeof root.direction !== 'string' && root.direction !== null) ||
    !ALLOWED_DIRECTIONS.has(root.direction)
  ) {
    return {
      code: 'invalid_terms_document',
      message: 'Arah teks dokumen ketentuan tidak valid.',
      pointer: `${rootPtr}/direction`,
    }
  }
  if (root.format !== '') {
    return {
      code: 'invalid_terms_document',
      message: 'Format utama dokumen ketentuan tidak valid.',
      pointer: `${rootPtr}/format`,
    }
  }
  if (root.indent !== 0) {
    return {
      code: 'invalid_terms_document',
      message: 'Indentasi utama dokumen ketentuan harus 0.',
      pointer: `${rootPtr}/indent`,
    }
  }
  return null
}

function validateRootChildren(children: unknown, rootPtr: string): LexicalValidationError | null {
  if (!Array.isArray(children) || children.length === 0) {
    return {
      code: 'invalid_terms_document',
      message: 'Dokumen ketentuan wajib memiliki minimal satu paragraf atau daftar.',
      pointer: `${rootPtr}/children`,
    }
  }
  const seenBlockIds = new Set<string>()
  for (let i = 0; i < children.length; i++) {
    const err = validateBlockNode(children[i], `${rootPtr}/children/${i}`, seenBlockIds)
    if (err) return err
  }
  if (children.length > MAX_ROOT_CHILDREN) {
    return {
      code: 'invalid_terms_document',
      message: 'Jumlah blok dalam dokumen ketentuan melebihi batas maksimal 200.',
      pointer: `${rootPtr}/children`,
    }
  }
  return null
}

export function validateLexicalTermsDocument(
  doc: unknown,
  basePtr = '',
): LexicalValidationError | null {
  const rootPtr = `${basePtr}/root`
  if (!isRecord(doc) || !isRecord(doc.root) || doc.root.type !== 'root') {
    return {
      code: 'invalid_terms_document',
      message: 'Struktur dokumen ketentuan tidak lengkap.',
      pointer: rootPtr,
    }
  }

  const structErr =
    validateRootMeta(doc.root, rootPtr) ??
    validateRootChildren(doc.root.children, rootPtr) ??
    validateExtraKeys(doc.root, ROOT_KEYS, rootPtr)
  if (structErr) return structErr

  if (doc.schemaVersion !== 1) {
    return {
      code: 'invalid_terms_document',
      message: 'Versi dokumen ketentuan tidak didukung.',
      pointer: `${basePtr}/schemaVersion`,
    }
  }
  if (doc.editor !== 'lexical') {
    return {
      code: 'invalid_terms_document',
      message: 'Jenis editor dokumen ketentuan tidak didukung.',
      pointer: `${basePtr}/editor`,
    }
  }
  const docExtraErr = validateExtraKeys(doc, DOC_KEYS, basePtr)
  if (docExtraErr) return docExtraErr

  const placeholderValues: ResolvedFieldValues = {
    basePrice: 'X',
    estimatedTurnaroundWorkingDays: 'X',
    includedRevisionCount: 'X',
    publicDesignerName: 'X',
    serviceName: 'X',
  }
  const plainText = renderDocumentPlainText(
    doc as unknown as LexicalTermsDocument,
    placeholderValues,
  )
  if (
    plainText.trim().length === 0 ||
    exceedsCodePointLimit(plainText, MAX_RENDERED_PLAIN_TEXT_CODE_POINTS)
  ) {
    return {
      code: 'invalid_terms_document',
      message: 'Isi ketentuan tidak boleh kosong atau melebihi 40.000 karakter.',
      pointer: rootPtr,
    }
  }

  return null
}

export function computeResolvedFieldValues(
  source: DynamicFieldResolutionSource,
): ResolvedFieldValues {
  const days = source.baseEstimatedTurnaroundWorkingDays
  return {
    basePrice: formatCanonicalIsoMoney(source.basePrice),
    estimatedTurnaroundWorkingDays: `${days} ${days === 1 ? 'Working Day' : 'Working Days'}`,
    includedRevisionCount: String(source.includedRevisionCount),
    publicDesignerName: source.publicDesignerName,
    serviceName: source.serviceName,
  }
}

function resolveInlineNode(
  node: LexicalInlineNode,
  values: ResolvedFieldValues,
): { readonly node: ResolvedLexicalInlineNode; readonly text: string } {
  if (node.type === 'text') return { node: { ...node }, text: node.text }
  if (node.type === 'linebreak') return { node: { ...node }, text: '\n' }
  if (node.type === 'dynamic-field') {
    const renderedText = values[node.field]
    return {
      node: { type: 'resolved-dynamic-field', field: node.field, renderedText, version: 1 },
      text: renderedText,
    }
  }

  const children: (LexicalTextNode | ResolvedDynamicFieldNode)[] = []
  let text = ''
  for (const child of node.children) {
    if (child.type === 'text') {
      children.push({ ...child })
      text += child.text
    } else {
      const renderedText = values[child.field]
      children.push({
        type: 'resolved-dynamic-field',
        field: child.field,
        renderedText,
        version: 1,
      })
      text += renderedText
    }
  }
  return { node: { ...node, children }, text }
}

function resolveInlineSequence(
  children: readonly LexicalInlineNode[],
  values: ResolvedFieldValues,
): { readonly nodes: ResolvedLexicalInlineNode[]; readonly text: string } {
  const nodes: ResolvedLexicalInlineNode[] = []
  let text = ''
  for (const child of children) {
    const resolved = resolveInlineNode(child, values)
    nodes.push(resolved.node)
    text += resolved.text
  }
  return { nodes, text }
}

function resolveBlockNode(
  block: LexicalBlockNode,
  values: ResolvedFieldValues,
): { readonly node: ResolvedLexicalBlockNode; readonly text: string } {
  if (block.type === 'paragraph' || block.type === 'heading') {
    const resolved = resolveInlineSequence(block.children, values)
    return { node: { ...block, children: resolved.nodes }, text: resolved.text }
  }

  const items = block.children.map(item => {
    const resolved = resolveInlineSequence(item.children, values)
    return { node: { ...item, children: resolved.nodes }, text: resolved.text }
  })
  const lines = items.map((entry, idx) => {
    const prefix = block.listType === 'number' ? `${block.start + idx}. ` : '- '
    return `${prefix}${entry.text}`
  })
  return { node: { ...block, children: items.map(entry => entry.node) }, text: lines.join('\n') }
}

function renderDocumentPlainText(doc: LexicalTermsDocument, values: ResolvedFieldValues): string {
  return doc.root.children.map(block => resolveBlockNode(block, values).text).join('\n\n')
}

export function resolveLexicalTermsPreview(
  doc: LexicalTermsDocument,
  options: {
    readonly serviceRevision: number
    readonly source: DynamicFieldResolutionSource
    readonly sourcePolicyRef: ServicePolicySourceRef
  },
):
  | { readonly error: LexicalValidationError; readonly ok: false }
  | { readonly ok: true; readonly value: ResolvedLexicalTermsDocument } {
  const validationErr = validateLexicalTermsDocument(doc)
  if (validationErr) return { error: validationErr, ok: false }
  if (!isSupportedIsoCurrency(options.source.basePrice.currency)) {
    return {
      ok: false,
      error: {
        code: 'invalid_terms_document',
        message: `Kode mata uang ${options.source.basePrice.currency} tidak didukung untuk format harga dasar.`,
        pointer: '/root',
      },
    }
  }
  if (
    !Number.isSafeInteger(options.source.basePrice.amount) ||
    options.source.basePrice.amount < 0
  ) {
    return {
      ok: false,
      error: {
        code: 'invalid_terms_document',
        message: 'Harga dasar harus berupa bilangan bulat non-negatif yang valid.',
        pointer: '/root',
      },
    }
  }

  const resolvedFieldValues = computeResolvedFieldValues(options.source)
  const resolvedBlocks: ResolvedLexicalBlockNode[] = []
  const blockTexts: string[] = []
  for (const block of doc.root.children) {
    const resolved = resolveBlockNode(block, resolvedFieldValues)
    resolvedBlocks.push(resolved.node)
    blockTexts.push(resolved.text)
  }
  const renderedPlainText = blockTexts.join('\n\n')
  if (
    renderedPlainText.trim().length === 0 ||
    exceedsCodePointLimit(renderedPlainText, MAX_RENDERED_PLAIN_TEXT_CODE_POINTS)
  ) {
    return {
      ok: false,
      error: {
        code: 'invalid_terms_document',
        message: 'Hasil ketentuan tidak boleh kosong atau melebihi 40.000 karakter.',
        pointer: '/root',
      },
    }
  }

  return {
    ok: true,
    value: {
      editor: 'lexical',
      renderedPlainText,
      resolvedFieldValues,
      root: { ...doc.root, children: resolvedBlocks },
      schemaVersion: 1,
      serviceRevision: options.serviceRevision,
      sourcePolicyRef: { ...options.sourcePolicyRef },
    },
  }
}

export function stripPrivateTermsMetadata(
  resolved: ResolvedLexicalTermsDocument,
): PublicResolvedLexicalTermsDocument {
  return {
    editor: resolved.editor,
    renderedPlainText: resolved.renderedPlainText,
    resolvedFieldValues: { ...resolved.resolvedFieldValues },
    root: resolved.root,
    schemaVersion: resolved.schemaVersion,
    serviceRevision: resolved.serviceRevision,
  }
}

export function makeTextNode(text: string, format: TextFormatBitmask = 0): LexicalTextNode {
  return {
    type: 'text',
    detail: 0,
    format,
    mode: 'normal',
    style: '',
    text,
    version: 1,
  }
}

export function makeDynamicFieldNode(field: DynamicFieldKey): LexicalDynamicFieldNode {
  return { type: 'dynamic-field', field, version: 1 }
}

export function makeParagraphBlock(
  children: readonly LexicalInlineNode[],
  blockId = createBlockUuid(),
): LexicalBlockNode {
  return {
    type: 'paragraph',
    blockId,
    children,
    direction: 'ltr',
    format: '',
    indent: 0,
    version: 1,
  }
}

export function makeHeadingBlock(
  tag: 'h2' | 'h3' | 'h4',
  children: readonly LexicalInlineNode[],
  blockId = createBlockUuid(),
): LexicalBlockNode {
  return {
    type: 'heading',
    blockId,
    children,
    direction: 'ltr',
    format: '',
    indent: 0,
    tag,
    version: 1,
  }
}

export function makeListItem(
  value: number,
  children: readonly LexicalInlineNode[],
  blockId = createBlockUuid(),
): LexicalListItemNode {
  return {
    type: 'listitem',
    blockId,
    children,
    direction: 'ltr',
    format: '',
    indent: 0,
    value,
    version: 1,
  }
}

export function makeListBlock(
  listType: 'bullet' | 'number',
  items: readonly LexicalListItemNode[],
): LexicalBlockNode {
  if (listType === 'bullet') {
    return {
      type: 'list',
      children: items,
      direction: 'ltr',
      format: '',
      indent: 0,
      listType: 'bullet',
      start: 1,
      tag: 'ul',
      version: 1,
    }
  }
  return {
    type: 'list',
    children: items,
    direction: 'ltr',
    format: '',
    indent: 0,
    listType: 'number',
    start: 1,
    tag: 'ol',
    version: 1,
  }
}

export function createStarterLexicalDocument(): LexicalTermsDocument {
  return {
    editor: 'lexical',
    schemaVersion: 1,
    root: {
      type: 'root',
      direction: 'ltr',
      format: '',
      indent: 0,
      version: 1,
      children: [
        makeParagraphBlock([
          makeTextNode('Layanan '),
          makeDynamicFieldNode('serviceName'),
          makeTextNode(' oleh '),
          makeDynamicFieldNode('publicDesignerName'),
          makeTextNode(' dimulai dari '),
          makeDynamicFieldNode('basePrice'),
          makeTextNode(' dengan estimasi '),
          makeDynamicFieldNode('estimatedTurnaroundWorkingDays'),
          makeTextNode(' dan termasuk '),
          makeDynamicFieldNode('includedRevisionCount'),
          makeTextNode(' kali revisi.'),
        ]),
      ],
    },
  }
}

const TOKEN_REGEX = /\[\[field:(\w+)\]\]/g
const TOKEN_START_REGEX = /^\[\[field:\w+\]\]/

function isEscapedAt(text: string, index: number): boolean {
  let backslashes = 0
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) {
    backslashes++
  }
  return backslashes % 2 === 1
}

function escapeLiteralTextForMarkup(
  text: string,
  insideLinkLabel: boolean,
  followedByDelimiter = false,
): string {
  // Double any run of 2+ backslashes or any backslash directly before '[' (or ']' in link labels)
  // or immediately preceding a delimiter ('[' of a token/link, or ']' closing a link label) so
  // unescaping '\\', '\[', and '\]' is 100% symmetric without adding noise to plain text.
  const backslashPattern = insideLinkLabel
    ? followedByDelimiter
      ? /\\+(?=[[\]]|$)|\\{2,}/g
      : /\\+(?=[[\]])|\\{2,}/g
    : followedByDelimiter
      ? /\\+(?=\[|$)|\\{2,}/g
      : /\\+(?=\[)|\\{2,}/g
  const out = text.replace(backslashPattern, match => match.replaceAll('\\', '\\\\'))

  if (insideLinkLabel) {
    return out.replaceAll('[', '\\[').replaceAll(']', '\\]')
  }

  const hasLinkCloser = out.includes('](')
  if (!hasLinkCloser && !out.includes('[[field:')) {
    return out
  }

  let escaped = ''
  for (let i = 0; i < out.length; i++) {
    const ch = out[i]
    if (
      ch === '[' &&
      !isEscapedAt(out, i) &&
      (hasLinkCloser || TOKEN_START_REGEX.test(out.slice(i)))
    ) {
      escaped += '\\['
    } else {
      escaped += ch
    }
  }
  return escaped
}

function serializeLinkUrlForMarkup(url: string): string {
  if (
    url.includes('(') ||
    url.includes(')') ||
    url.includes('<') ||
    url.includes('>') ||
    /\s/.test(url)
  ) {
    const escapedUrl = url.replace(/([\\>])/g, '\\$1')
    return `<${escapedUrl}>`
  }
  return url
}

function serializeLinkChildrenToMarkup(
  children: readonly (LexicalTextNode | LexicalDynamicFieldNode)[],
): string {
  const parts: string[] = []
  let textBuffer = ''
  const flushText = (followedByDelimiter: boolean) => {
    if (!textBuffer) return
    parts.push(escapeLiteralTextForMarkup(textBuffer, true, followedByDelimiter))
    textBuffer = ''
  }
  for (const child of children) {
    if (child.type === 'text') {
      textBuffer += child.text
    } else {
      flushText(true)
      parts.push(`[[field:${child.field}]]`)
    }
  }
  // Trailing text in a link label is immediately followed by the closing ']' delimiter
  flushText(true)
  return parts.join('')
}

export function serializeInlineNodesToMarkup(nodes: readonly LexicalInlineNode[]): string {
  const parts: string[] = []
  let textBuffer = ''
  const flushText = (followedByDelimiter: boolean) => {
    if (!textBuffer) return
    parts.push(escapeLiteralTextForMarkup(textBuffer, false, followedByDelimiter))
    textBuffer = ''
  }
  for (const node of nodes) {
    if (node.type === 'text') {
      textBuffer += node.text
    } else if (node.type === 'linebreak') {
      flushText(false)
      parts.push('\n')
    } else if (node.type === 'dynamic-field') {
      flushText(true)
      parts.push(`[[field:${node.field}]]`)
    } else if (node.type === 'link') {
      flushText(true)
      const inner = serializeLinkChildrenToMarkup(node.children)
      parts.push(`[${inner}](${serializeLinkUrlForMarkup(node.url)})`)
    }
  }
  flushText(false)
  return parts.join('')
}

function splitTextIntoContractNodes(
  text: string,
  textFormat: TextFormatBitmask,
): LexicalTextNode[] {
  if (!text) return []
  const codePoints = Array.from(text)
  if (codePoints.length <= MAX_TEXT_CODE_POINTS) {
    return [makeTextNode(text, textFormat)]
  }
  const nodes: LexicalTextNode[] = []
  for (let i = 0; i < codePoints.length; i += MAX_TEXT_CODE_POINTS) {
    nodes.push(makeTextNode(codePoints.slice(i, i + MAX_TEXT_CODE_POINTS).join(''), textFormat))
  }
  return nodes
}

function parseLinkLabelChildren(
  linkLabel: string,
  textFormat: TextFormatBitmask,
): (LexicalTextNode | LexicalDynamicFieldNode)[] {
  const children: (LexicalTextNode | LexicalDynamicFieldNode)[] = []
  let literalBuf = ''
  let i = 0

  const flushLiteral = () => {
    if (!literalBuf) return
    children.push(...splitTextIntoContractNodes(literalBuf, textFormat))
    literalBuf = ''
  }

  while (i < linkLabel.length) {
    const ch = linkLabel[i]
    if (ch === '\\' && i + 1 < linkLabel.length) {
      const next = linkLabel[i + 1]
      if (next === '\\' || next === '[' || next === ']') {
        literalBuf += next
        i += 2
        continue
      }
    }
    if (ch === '[') {
      const tokenMatch = TOKEN_START_REGEX.exec(linkLabel.slice(i))
      if (tokenMatch) {
        flushLiteral()
        const key = tokenMatch[0].slice(8, -2)
        children.push(makeDynamicFieldNode(key as DynamicFieldKey))
        i += tokenMatch[0].length
        continue
      }
    }
    literalBuf += ch
    i++
  }

  flushLiteral()
  return children
}

interface PreservedLinkMeta {
  readonly rel: 'noopener noreferrer' | 'noreferrer'
  readonly target: '_blank' | null
  readonly title?: string | null
}

function buildParsedLinkNode(
  label: string,
  url: string,
  textFormat: TextFormatBitmask,
  existingLinksByUrl?: Map<string, PreservedLinkMeta[]>,
): LexicalInlineNode {
  const queue = existingLinksByUrl?.get(url)
  const existing = queue && queue.length > 0 ? queue.shift() : undefined
  return {
    type: 'link',
    children: parseLinkLabelChildren(label, textFormat),
    rel: existing?.rel ?? 'noopener noreferrer',
    target: existing ? existing.target : '_blank',
    ...(existing?.title !== undefined ? { title: existing.title } : {}),
    url,
    version: 1,
  }
}

interface ParsedLinkMatch {
  readonly endIndex: number
  readonly label: string
  readonly url: string
}

function findLinkLabelEnd(line: string, start: number): number {
  let i = start + 1
  while (i < line.length) {
    const ch = line[i]
    if (
      ch === '\\' &&
      i + 1 < line.length &&
      (line[i + 1] === '\\' || line[i + 1] === '[' || line[i + 1] === ']')
    ) {
      i += 2
      continue
    }
    if (ch === '[') {
      const tokenMatch = TOKEN_START_REGEX.exec(line.slice(i))
      if (!tokenMatch) return -1
      i += tokenMatch[0].length
      continue
    }
    if (ch === ']') return i
    i++
  }
  return -1
}

function parseAngleBracketUrl(
  line: string,
  urlStart: number,
): { readonly endIndex: number; readonly url: string } | null {
  let url = ''
  let j = urlStart + 1
  while (j < line.length) {
    const ch = line[j]
    if (ch === '\\' && j + 1 < line.length && (line[j + 1] === '\\' || line[j + 1] === '>')) {
      url += line[j + 1]
      j += 2
      continue
    }
    if (ch === '>') {
      return line[j + 1] === ')' && url.length > 0 ? { endIndex: j + 2, url } : null
    }
    url += ch
    j++
  }
  return null
}

function parseBalancedParenUrl(
  line: string,
  urlStart: number,
): { readonly endIndex: number; readonly url: string } | null {
  let depth = 0
  for (let j = urlStart; j < line.length; j++) {
    const ch = line[j]
    if (ch === undefined || /\s/.test(ch)) return null
    if (ch === '(') {
      depth++
    } else if (ch === ')') {
      if (depth === 0) {
        const url = line.slice(urlStart, j)
        return url.length > 0 ? { endIndex: j + 1, url } : null
      }
      depth--
    }
  }
  return null
}

function tryParseLinkAt(line: string, start: number): ParsedLinkMatch | null {
  if (line[start] !== '[') return null
  const labelEnd = findLinkLabelEnd(line, start)
  if (labelEnd <= start + 1 || line[labelEnd + 1] !== '(') return null

  const label = line.slice(start + 1, labelEnd)
  const urlStart = labelEnd + 2
  if (urlStart >= line.length) return null

  const urlRes =
    line[urlStart] === '<'
      ? parseAngleBracketUrl(line, urlStart)
      : parseBalancedParenUrl(line, urlStart)
  return urlRes ? { endIndex: urlRes.endIndex, label, url: urlRes.url } : null
}

function parseLineToInlineNodes(
  line: string,
  textFormat: TextFormatBitmask,
  existingLinksByUrl?: Map<string, PreservedLinkMeta[]>,
): LexicalInlineNode[] {
  const nodes: LexicalInlineNode[] = []
  let literalBuf = ''
  let i = 0

  const flushLiteral = () => {
    if (!literalBuf) return
    nodes.push(...splitTextIntoContractNodes(literalBuf, textFormat))
    literalBuf = ''
  }

  while (i < line.length) {
    const ch = line[i]
    if (ch === '\\' && i + 1 < line.length) {
      const next = line[i + 1]
      if (next === '\\' || next === '[') {
        literalBuf += next
        i += 2
        continue
      }
    }
    if (ch === '[') {
      const tokenMatch = TOKEN_START_REGEX.exec(line.slice(i))
      if (tokenMatch) {
        flushLiteral()
        const key = tokenMatch[0].slice(8, -2)
        nodes.push(makeDynamicFieldNode(key as DynamicFieldKey))
        i += tokenMatch[0].length
        continue
      }
      const linkMatch = tryParseLinkAt(line, i)
      if (linkMatch) {
        flushLiteral()
        nodes.push(
          buildParsedLinkNode(linkMatch.label, linkMatch.url, textFormat, existingLinksByUrl),
        )
        i = linkMatch.endIndex
        continue
      }
    }
    literalBuf += ch
    i++
  }

  flushLiteral()
  return nodes
}

function collectExistingLinksByUrl(
  previousNodes?: readonly LexicalInlineNode[],
): Map<string, PreservedLinkMeta[]> {
  const existingLinksByUrl = new Map<string, PreservedLinkMeta[]>()
  if (!previousNodes) return existingLinksByUrl
  for (const node of previousNodes) {
    if (node.type === 'link') {
      const queue = existingLinksByUrl.get(node.url) ?? []
      queue.push({
        rel: node.rel,
        target: node.target,
        ...(node.title !== undefined ? { title: node.title } : {}),
      })
      existingLinksByUrl.set(node.url, queue)
    }
  }
  return existingLinksByUrl
}

export function parseMarkupToInlineNodes(
  raw: string,
  textFormat: TextFormatBitmask = 0,
  previousNodes?: readonly LexicalInlineNode[],
): LexicalInlineNode[] {
  const existingLinksByUrl = collectExistingLinksByUrl(previousNodes)
  const nodes: LexicalInlineNode[] = []
  const lines = raw.split('\n')
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex] ?? ''
    if (lineIndex > 0) nodes.push({ type: 'linebreak', version: 1 })
    if (line) nodes.push(...parseLineToInlineNodes(line, textFormat, existingLinksByUrl))
  }
  return nodes
}

function replaceUnknownFieldTokens(text: string, replacement: string): string {
  return text.replace(TOKEN_REGEX, (full, key: string, offset: number) =>
    isEscapedAt(text, offset) || ALLOWED_DYNAMIC_FIELD_SET.has(key) ? full : replacement,
  )
}

function replaceExpressionPatterns(text: string, replacement: string): string {
  return replaceUnknownFieldTokens(text, replacement)
    .replace(/\{\{[^}]*\}\}/g, replacement)
    .replace(/\$\{[^}]*\}/g, replacement)
    .replace(/<%[\s\S]*?%>/g, replacement)
    .replace(/\{%[\s\S]*?%\}/g, replacement)
    .replace(/<\?[\s\S]*?\?>/g, replacement)
    .replace(FORBIDDEN_EXPRESSION_PATTERN, replacement)
}

export function containsForbiddenExpression(text: string): boolean {
  if (FORBIDDEN_EXPRESSION_PATTERN.test(text)) return true
  for (const match of text.matchAll(TOKEN_REGEX)) {
    const matchIndex = match.index ?? 0
    if (match[1] && !isEscapedAt(text, matchIndex) && !ALLOWED_DYNAMIC_FIELD_SET.has(match[1])) {
      return true
    }
  }
  return false
}

export function stripForbiddenExpressionsFromText(text: string): string {
  return replaceExpressionPatterns(text, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function replaceForbiddenExpressionsWithField(text: string, field: DynamicFieldKey): string {
  const token = `[[field:${field}]]`
  return replaceExpressionPatterns(text, token).trim() || token
}
