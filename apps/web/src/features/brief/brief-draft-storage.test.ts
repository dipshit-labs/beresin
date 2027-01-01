import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  clearBriefDraft,
  consumeReturnedFromAuth,
  loadBriefDraft,
  markReturnedFromAuth,
  partitionAttachmentClaims,
  replaceAttachmentClaim,
  saveBriefDraft,
  summarizeBriefDraft,
} from './brief-draft-storage'

const storageMap = new Map<string, string>()

const mockSessionStorage: Storage = {
  clear() {
    storageMap.clear()
  },
  getItem(key: string) {
    return storageMap.get(key) ?? null
  },
  key(index: number) {
    return [...storageMap.keys()][index] ?? null
  },
  get length() {
    return storageMap.size
  },
  removeItem(key: string) {
    storageMap.delete(key)
  },
  setItem(key: string, value: string) {
    storageMap.set(key, value)
  },
}

describe('brief-draft-storage', () => {
  beforeEach(() => {
    storageMap.clear()
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { sessionStorage: mockSessionStorage },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    storageMap.clear()
    Reflect.deleteProperty(globalThis, 'window')
  })

  it('persists recoverable Brief data and partitions still-valid vs expired attachment claims without replacing unaffected files', () => {
    const now = Date.parse('2026-12-30T00:00:00Z')
    const validClaim = {
      claimExpiresAt: new Date(now + 20 * 60 * 1000).toISOString(),
      claimToken: 'opaque-valid-claim',
      contentType: 'application/pdf',
      fileId: 'file-valid-1',
      fileName: 'moodboard.pdf',
      sizeBytes: 240_000,
    }
    const expiredClaim = {
      claimExpiresAt: new Date(now - 60 * 1000).toISOString(),
      claimToken: 'opaque-expired-claim',
      contentType: 'image/png',
      fileId: 'file-expired-2',
      fileName: 'sketsa-awal.png',
      sizeBytes: 120_000,
    }

    saveBriefDraft(
      'demo-studio',
      'poster-acara',
      {
        answers: { ukuran: 'A3' },
        budgetInput: '750000',
        clientEmail: 'raka@example.org',
        clientName: 'Raka Mahendra',
        description: 'Poster konser akustik ukuran A3 300 DPI.',
        preferredDeadline: '2027-01-20',
      },
      [validClaim, expiredClaim],
    )

    const loaded = loadBriefDraft('demo-studio', 'poster-acara')
    expect(loaded).not.toBeNull()
    expect(loaded?.values.description).toBe('Poster konser akustik ukuran A3 300 DPI.')
    expect(loaded?.attachments).toHaveLength(2)

    const partitioned = partitionAttachmentClaims(loaded?.attachments ?? [], now)
    expect(partitioned.valid.map(item => item.fileId)).toStrictEqual(['file-valid-1'])
    expect(partitioned.expired.map(item => item.fileId)).toStrictEqual(['file-expired-2'])

    const summary = summarizeBriefDraft('demo-studio', 'poster-acara', now)
    expect(summary).toStrictEqual({
      expiredAttachmentCount: 1,
      hasContent: true,
      totalAttachmentCount: 2,
      validAttachmentCount: 1,
    })

    // Replacing only the expired file leaves file-valid-1 untouched
    const replacement = {
      ...expiredClaim,
      claimExpiresAt: new Date(now + 30 * 60 * 1000).toISOString(),
      claimToken: 'opaque-fresh-claim',
      fileId: 'file-fresh-2',
    }
    const updated = replaceAttachmentClaim(loaded?.attachments ?? [], 'file-expired-2', replacement)
    expect(updated[0]).toStrictEqual(validClaim)
    expect(updated[1]).toStrictEqual(replacement)

    markReturnedFromAuth('demo-studio', 'poster-acara')
    expect(consumeReturnedFromAuth('demo-studio', 'poster-acara')).toBe(true)
    expect(consumeReturnedFromAuth('demo-studio', 'poster-acara')).toBe(false)

    clearBriefDraft('demo-studio', 'poster-acara')
    expect(loadBriefDraft('demo-studio', 'poster-acara')).toBeNull()
  })

  it('ignores storage removeItem failures when persisting an empty draft', () => {
    const removeSpy = vi.spyOn(mockSessionStorage, 'removeItem').mockImplementation(() => {
      throw new DOMException('Storage disabled', 'SecurityError')
    })

    expect(() =>
      saveBriefDraft(
        'demo-studio',
        'poster-acara',
        {
          answers: {},
          budgetInput: '',
          clientEmail: '',
          clientName: '',
          description: '',
          preferredDeadline: '',
        },
        [],
      ),
    ).not.toThrow()
    expect(removeSpy).toHaveBeenCalledTimes(1)
  })
})
