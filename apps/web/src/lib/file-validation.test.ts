import type { FileCandidate } from './file-validation'

import { describe, expect, it } from 'vitest'

import {
  isSupportedAttachmentType,
  MAX_ATTACHMENT_COUNT,
  MAX_ATTACHMENT_SIZE_BYTES,
  validateSelectedFiles,
} from './file-validation'

function makeFile(name: string, type: string, size = 1024, lastModified?: number): FileCandidate {
  return lastModified === undefined ? { name, type, size } : { name, type, lastModified, size }
}

describe('isSupportedAttachmentType', () => {
  it('accepts PNG, JPG, WebP, and PDF by MIME type or extension', () => {
    expect(isSupportedAttachmentType({ name: 'ref.png', type: 'image/png' })).toBe(true)
    expect(isSupportedAttachmentType({ name: 'ref.jpg', type: 'image/jpeg' })).toBe(true)
    expect(isSupportedAttachmentType({ name: 'ref.webp', type: 'image/webp' })).toBe(true)
    expect(isSupportedAttachmentType({ name: 'brief.pdf', type: 'application/pdf' })).toBe(true)
    expect(isSupportedAttachmentType({ name: 'fallback.PDF', type: '' })).toBe(true)
  })

  it('rejects unsupported formats', () => {
    expect(isSupportedAttachmentType({ name: 'raw.psd', type: 'image/vnd.adobe.photoshop' })).toBe(
      false,
    )
    expect(isSupportedAttachmentType({ name: 'archive.zip', type: 'application/zip' })).toBe(false)
  })
})

describe('validateSelectedFiles', () => {
  it('accepts valid files up to 5 items and 10 MB each', () => {
    const incoming = [
      makeFile('a.png', 'image/png', 1_500_000),
      makeFile('b.jpg', 'image/jpeg', MAX_ATTACHMENT_SIZE_BYTES),
      makeFile('c.webp', 'image/webp', 500_000),
      makeFile('d.pdf', 'application/pdf', 2_000_000),
    ]

    const result = validateSelectedFiles([], incoming)
    expect(result.accepted).toHaveLength(4)
    expect(result.errors).toHaveLength(0)
  })

  it('reports invalid type, empty file, oversize, duplicate, and max count in Bahasa Indonesia', () => {
    const existing = [
      makeFile('satu.png', 'image/png', 2000),
      makeFile('dua.png', 'image/png', 2000),
      makeFile('tiga.png', 'image/png', 2000),
      makeFile('empat.png', 'image/png', 2000),
    ]

    const incoming = [
      makeFile('vector.svg', 'image/svg+xml', 1000),
      makeFile('kosong.png', 'image/png', 0),
      makeFile('terlalu-besar.pdf', 'application/pdf', MAX_ATTACHMENT_SIZE_BYTES + 1),
      makeFile('satu.png', 'image/png', 2000),
      makeFile('lima.webp', 'image/webp', 3000),
      makeFile('enam.jpg', 'image/jpeg', 3000),
    ]

    const result = validateSelectedFiles(existing, incoming)
    expect(result.accepted).toHaveLength(1)
    expect(result.accepted[0]?.name).toBe('lima.webp')
    expect(result.errors).toHaveLength(5)
    expect(result.errors.map(err => err.code)).toStrictEqual([
      'invalid_type',
      'empty_file',
      'max_size',
      'duplicate',
      'max_count',
    ])
    expect(result.errors[0]?.message).toContain('PNG, JPG, WebP, atau PDF')
    expect(result.errors[4]?.message).toContain(`Maksimal ${MAX_ATTACHMENT_COUNT} berkas`)
  })

  it('distinguishes files with the same name, size, and type when lastModified differs', () => {
    const existing = [makeFile('referensi.png', 'image/png', 4096, 1_700_000_000_000)]
    const incoming = [
      makeFile('referensi.png', 'image/png', 4096, 1_700_000_000_000),
      makeFile('referensi.png', 'image/png', 4096, 1_700_000_123_456),
    ]

    const result = validateSelectedFiles(existing, incoming)
    expect(result.accepted).toHaveLength(1)
    expect(result.accepted[0]?.lastModified).toBe(1_700_000_123_456)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]?.code).toBe('duplicate')
  })
})
