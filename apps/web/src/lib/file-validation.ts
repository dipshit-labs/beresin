import { formatFileSizeId } from './format'

/**
 * Batas unggahan sesuai `contracts/http/v1/schemas/common.yaml`:
 *
 * - AttachmentContentType: image/png, image/jpeg, image/webp, application/pdf
 * - UploadSizeBytes: maximum 10_000_000 bytes (10 MB)
 * - PrivateFiles: maxItems 5
 */
export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
] as const

export const ALLOWED_ATTACHMENT_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.pdf'] as const

/**
 * Batas unggahan contoh karya publik sesuai `contracts/http/v1/schemas/catalog.yaml`:
 *
 * - ServiceSampleContentType: image/png, image/jpeg, image/webp (tanpa PDF)
 * - UploadSizeBytes: maximum 10_000_000 bytes (10 MB)
 */
export const ALLOWED_SAMPLE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

export const ALLOWED_SAMPLE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'] as const

export const MAX_ATTACHMENT_SIZE_BYTES = 10_000_000
export const MAX_ATTACHMENT_COUNT = 5
export const MAX_SAMPLE_COUNT = 6

export const ATTACHMENT_ACCEPT_ATTRIBUTE = [
  ...ALLOWED_ATTACHMENT_MIME_TYPES,
  ...ALLOWED_ATTACHMENT_EXTENSIONS,
].join(',')

export const SAMPLE_ACCEPT_ATTRIBUTE = [
  ...ALLOWED_SAMPLE_MIME_TYPES,
  ...ALLOWED_SAMPLE_EXTENSIONS,
].join(',')

export interface FileCandidate {
  readonly lastModified?: number
  readonly name: string
  readonly size: number
  readonly type: string
}

export type FileValidationErrorCode =
  | 'empty_file'
  | 'invalid_type'
  | 'max_count'
  | 'max_size'
  | 'duplicate'

export interface FileValidationError {
  readonly code: FileValidationErrorCode
  readonly fileName: string
  readonly message: string
}

export interface FileValidationConstraints {
  readonly allowedExtensions?: readonly string[]
  readonly allowedFormatsLabel?: string
  readonly allowedMimeTypes?: readonly string[]
  readonly maxFiles?: number
  readonly maxSizeBytes?: number
}

export interface FileValidationResult<T extends FileCandidate> {
  readonly accepted: readonly T[]
  readonly errors: readonly FileValidationError[]
}

function getFileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.')
  if (dotIndex < 0) {
    return ''
  }
  return fileName.slice(dotIndex).toLowerCase()
}

export function isSupportedAttachmentType(
  file: Pick<FileCandidate, 'name' | 'type'>,
  allowedMimeTypes: readonly string[] = ALLOWED_ATTACHMENT_MIME_TYPES,
  allowedExtensions: readonly string[] = ALLOWED_ATTACHMENT_EXTENSIONS,
): boolean {
  const normalizedMime = file.type.trim().toLowerCase()
  if (normalizedMime.length > 0 && allowedMimeTypes.includes(normalizedMime)) {
    return true
  }

  const extension = getFileExtension(file.name)
  return extension.length > 0 && allowedExtensions.includes(extension)
}

function getFileSignature(file: FileCandidate): string {
  const modifiedPart = typeof file.lastModified === 'number' ? String(file.lastModified) : ''
  return `${file.name.toLowerCase()}::${file.size}::${file.type.toLowerCase()}::${modifiedPart}`
}

/**
 * Validasi daftar berkas yang baru dipilih terhadap berkas yang sudah ada. Mengembalikan berkas
 * yang lolos dan daftar error dalam Bahasa Indonesia.
 */
export function validateSelectedFiles<T extends FileCandidate>(
  existingFiles: readonly FileCandidate[],
  incomingFiles: readonly T[],
  constraints: FileValidationConstraints = {},
): FileValidationResult<T> {
  const maxFiles = constraints.maxFiles ?? MAX_ATTACHMENT_COUNT
  const maxSizeBytes = constraints.maxSizeBytes ?? MAX_ATTACHMENT_SIZE_BYTES
  const allowedMimeTypes = constraints.allowedMimeTypes ?? ALLOWED_ATTACHMENT_MIME_TYPES
  const allowedExtensions = constraints.allowedExtensions ?? ALLOWED_ATTACHMENT_EXTENSIONS
  const allowedFormatsLabel = constraints.allowedFormatsLabel ?? 'PNG, JPG, WebP, atau PDF'

  const accepted: T[] = []
  const errors: FileValidationError[] = []
  const seenSignatures = new Set(existingFiles.map(getFileSignature))

  for (const file of incomingFiles) {
    if (!isSupportedAttachmentType(file, allowedMimeTypes, allowedExtensions)) {
      errors.push({
        code: 'invalid_type',
        fileName: file.name,
        message: `"${file.name}" tidak didukung. Gunakan format ${allowedFormatsLabel}.`,
      })
      continue
    }

    if (file.size <= 0) {
      errors.push({
        code: 'empty_file',
        fileName: file.name,
        message: `"${file.name}" kosong (0 B) dan tidak dapat dilampirkan.`,
      })
      continue
    }

    if (file.size > maxSizeBytes) {
      errors.push({
        code: 'max_size',
        fileName: file.name,
        message: `"${file.name}" melebihi batas ukuran ${formatFileSizeId(maxSizeBytes)} (${formatFileSizeId(file.size)}).`,
      })
      continue
    }

    const signature = getFileSignature(file)
    if (seenSignatures.has(signature)) {
      errors.push({
        code: 'duplicate',
        fileName: file.name,
        message: `"${file.name}" sudah ada di daftar lampiran.`,
      })
      continue
    }

    if (existingFiles.length + accepted.length >= maxFiles) {
      errors.push({
        code: 'max_count',
        fileName: file.name,
        message: `Maksimal ${maxFiles} berkas dapat dilampirkan. "${file.name}" tidak ditambahkan.`,
      })
      continue
    }

    seenSignatures.add(signature)
    accepted.push(file)
  }

  return { accepted, errors }
}

export type SampleImageMimeType = (typeof ALLOWED_SAMPLE_MIME_TYPES)[number]

export type AttachmentMimeType = (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number]

/**
 * Resolve the canonical MIME type for a private Brief or Project attachment (PNG, JPEG, WebP, or
 * PDF). Returns `null` for unsupported formats.
 */
export function resolveAttachmentContentType(
  file: Pick<FileCandidate, 'name' | 'type'>,
): AttachmentMimeType | null {
  const normalizedMime = file.type.trim().toLowerCase()
  if (
    normalizedMime === 'image/png' ||
    normalizedMime === 'image/jpeg' ||
    normalizedMime === 'image/webp' ||
    normalizedMime === 'application/pdf'
  ) {
    return normalizedMime
  }

  const ext = getFileExtension(file.name)
  if (ext === '.png') {
    return 'image/png'
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return 'image/jpeg'
  }
  if (ext === '.webp') {
    return 'image/webp'
  }
  if (ext === '.pdf') {
    return 'application/pdf'
  }

  return null
}

/**
 * Resolve the canonical MIME type for a Service public work sample (PNG, JPEG, or WebP only).
 * Returns `null` for unsupported formats including PDF.
 */
export function resolveSampleContentType(
  file: Pick<FileCandidate, 'name' | 'type'>,
): SampleImageMimeType | null {
  const normalizedMime = file.type.trim().toLowerCase()
  if (
    normalizedMime === 'image/png' ||
    normalizedMime === 'image/jpeg' ||
    normalizedMime === 'image/webp'
  ) {
    return normalizedMime
  }

  const ext = getFileExtension(file.name)
  if (ext === '.png') {
    return 'image/png'
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return 'image/jpeg'
  }
  if (ext === '.webp') {
    return 'image/webp'
  }

  return null
}

/**
 * Validate Service public work sample files: strictly PNG, JPG, or WebP (no PDF), up to 10 MB.
 */
export function validateSampleFiles<T extends FileCandidate>(
  existingFiles: readonly FileCandidate[],
  incomingFiles: readonly T[],
  constraints: Omit<
    FileValidationConstraints,
    'allowedExtensions' | 'allowedFormatsLabel' | 'allowedMimeTypes'
  > = {},
): FileValidationResult<T> {
  return validateSelectedFiles(existingFiles, incomingFiles, {
    ...constraints,
    allowedExtensions: ALLOWED_SAMPLE_EXTENSIONS,
    allowedFormatsLabel: 'PNG, JPG, atau WebP',
    allowedMimeTypes: ALLOWED_SAMPLE_MIME_TYPES,
    maxFiles: constraints.maxFiles ?? MAX_SAMPLE_COUNT,
    maxSizeBytes: constraints.maxSizeBytes ?? MAX_ATTACHMENT_SIZE_BYTES,
  })
}
