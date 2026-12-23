import type { FileCandidate } from './file-validation.ts'

import assert from 'node:assert/strict'
// oxlint-disable-next-line vitest/no-import-node-test -- Web helper unit tests run directly on Node.js.
import { describe, it } from 'node:test'

import {
  isSupportedAttachmentType,
  MAX_ATTACHMENT_COUNT,
  MAX_ATTACHMENT_SIZE_BYTES,
  validateSelectedFiles,
} from './file-validation.ts'

function makeFile(name: string, type: string, size = 1024, lastModified?: number): FileCandidate {
  return lastModified === undefined ? { name, type, size } : { name, type, lastModified, size }
}

describe('isSupportedAttachmentType', () => {
  it('accepts PNG, JPG, WebP, and PDF by MIME type or extension', () => {
    assert.equal(isSupportedAttachmentType({ name: 'ref.png', type: 'image/png' }), true)
    assert.equal(isSupportedAttachmentType({ name: 'ref.jpg', type: 'image/jpeg' }), true)
    assert.equal(isSupportedAttachmentType({ name: 'ref.webp', type: 'image/webp' }), true)
    assert.equal(isSupportedAttachmentType({ name: 'brief.pdf', type: 'application/pdf' }), true)
    assert.equal(isSupportedAttachmentType({ name: 'fallback.PDF', type: '' }), true)
  })

  it('rejects unsupported formats', () => {
    assert.equal(
      isSupportedAttachmentType({ name: 'raw.psd', type: 'image/vnd.adobe.photoshop' }),
      false,
    )
    assert.equal(isSupportedAttachmentType({ name: 'archive.zip', type: 'application/zip' }), false)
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
    assert.equal(result.accepted.length, 4)
    assert.equal(result.errors.length, 0)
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
    assert.equal(result.accepted.length, 1)
    assert.equal(result.accepted[0]?.name, 'lima.webp')
    assert.equal(result.errors.length, 5)
    assert.deepEqual(
      result.errors.map(err => err.code),
      ['invalid_type', 'empty_file', 'max_size', 'duplicate', 'max_count'],
    )
    assert.ok(result.errors[0]?.message.includes('PNG, JPG, WebP, atau PDF'))
    assert.ok(result.errors[4]?.message.includes(`Maksimal ${MAX_ATTACHMENT_COUNT} berkas`))
  })

  it('distinguishes files with the same name, size, and type when lastModified differs', () => {
    const existing = [makeFile('referensi.png', 'image/png', 4096, 1_700_000_000_000)]
    const incoming = [
      makeFile('referensi.png', 'image/png', 4096, 1_700_000_000_000),
      makeFile('referensi.png', 'image/png', 4096, 1_700_000_123_456),
    ]

    const result = validateSelectedFiles(existing, incoming)
    assert.equal(result.accepted.length, 1)
    assert.equal(result.accepted[0]?.lastModified, 1_700_000_123_456)
    assert.equal(result.errors.length, 1)
    assert.equal(result.errors[0]?.code, 'duplicate')
  })
})
