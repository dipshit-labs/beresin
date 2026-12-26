import { randomBytes } from 'node:crypto'

export interface SyntheticAttachment {
  readonly buffer: Buffer
  readonly mimeType: string
  readonly name: string
}

// Valid 1x1 transparent PNG (68 bytes). Avoids committing binary fixture files.
const MINIMAL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const MINIMAL_PDF_SOURCE = [
  '%PDF-1.4',
  '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
  '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
  '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj',
  'xref',
  '0 4',
  '0000000000 65535 f ',
  '0000000009 00000 n ',
  '0000000058 00000 n ',
  '0000000115 00000 n ',
  'trailer << /Size 4 /Root 1 0 R >>',
  'startxref',
  '189',
  '%%EOF',
].join('\n')

export function createSyntheticPngAttachment(name = 'hasil-akhir-e2e.png'): SyntheticAttachment {
  return {
    name,
    buffer: Buffer.from(MINIMAL_PNG_BASE64, 'base64'),
    mimeType: 'image/png',
  }
}

export function createSyntheticPdfAttachment(name = 'referensi-e2e.pdf'): SyntheticAttachment {
  return {
    name,
    buffer: Buffer.from(MINIMAL_PDF_SOURCE, 'utf8'),
    mimeType: 'application/pdf',
  }
}

export function createUniqueRunTag(): string {
  const timePart = Date.now().toString(36).slice(-5)
  const randPart = randomBytes(2).toString('hex')
  return `${timePart}${randPart}`
}
