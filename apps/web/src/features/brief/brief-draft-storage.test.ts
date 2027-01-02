import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  checkpointBriefAttachmentClaim,
  clearBriefDraft,
  clearBriefDraftIfRevisionMatches,
  clearBriefSubmissionIdempotencyKeyIfMatches,
  consumeReturnedFromAuth,
  createDraftInstanceId,
  loadBriefDraft,
  markReturnedFromAuth,
  partitionAttachmentClaims,
  replaceAttachmentClaim,
  resolveBriefSubmissionIdempotencyKey,
  saveBriefDraft,
  subscribeBriefAttachmentCheckpoints,
  subscribeBriefDraftCompletions,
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

  it('checkpoints claims without mutating contentRevision, clears matching revisions, and prevents late uploads from resurrecting cleared drafts', () => {
    const now = Date.parse('2026-12-30T00:00:00Z')
    const revision = { contentRevision: 2, draftInstanceId: createDraftInstanceId() }
    const values = {
      answers: {},
      budgetInput: '',
      clientEmail: 'nala@example.org',
      clientName: 'Nala',
      description: 'Poster akustik dengan referensi tersimpan.',
      preferredDeadline: '',
    }
    saveBriefDraft('demo-studio', 'poster-acara', values, [], revision)

    const claimA = {
      claimExpiresAt: new Date(now + 10 * 60 * 1000).toISOString(),
      claimToken: 'tok-a',
      contentType: 'image/png',
      fileId: 'file-a',
      fileName: 'a.png',
      sizeBytes: 1024,
    }
    expect(checkpointBriefAttachmentClaim('demo-studio', 'poster-acara', claimA, revision)).toBe(
      true,
    )
    // Duplicate checkpoint is idempotent and keeps the same draftInstanceId & contentRevision
    expect(checkpointBriefAttachmentClaim('demo-studio', 'poster-acara', claimA, revision)).toBe(
      true,
    )
    const afterCheckpoint = loadBriefDraft('demo-studio', 'poster-acara')
    expect(afterCheckpoint?.attachments).toHaveLength(1)
    expect(afterCheckpoint?.contentRevision).toBe(2)
    expect(afterCheckpoint?.draftInstanceId).toBe(revision.draftInstanceId)

    // Mismatched revision does not clear
    expect(
      clearBriefDraftIfRevisionMatches('demo-studio', 'poster-acara', {
        ...revision,
        contentRevision: 1,
      }),
    ).toBe(false)
    expect(loadBriefDraft('demo-studio', 'poster-acara')).not.toBeNull()

    // Matching revision clears even after claim checkpoints
    expect(clearBriefDraftIfRevisionMatches('demo-studio', 'poster-acara', revision)).toBe(true)
    expect(loadBriefDraft('demo-studio', 'poster-acara')).toBeNull()

    // Late upload after draft clearance must NOT resurrect the draft
    expect(checkpointBriefAttachmentClaim('demo-studio', 'poster-acara', claimA, revision)).toBe(
      false,
    )
    expect(loadBriefDraft('demo-studio', 'poster-acara')).toBeNull()
  })

  it('replaces replacedFileId in place when refreshing a checkpointed claim and notifies active subscribers', () => {
    const now = Date.parse('2026-12-30T00:00:00Z')
    const revision = { contentRevision: 3, draftInstanceId: createDraftInstanceId() }
    const values = {
      answers: {},
      budgetInput: '',
      clientEmail: 'nala@example.org',
      clientName: 'Nala',
      description: 'Poster akustik dengan dua lampiran.',
      preferredDeadline: '',
    }
    saveBriefDraft('demo-studio', 'poster-acara', values, [], revision)

    const receivedEvents: string[] = []
    const unsubscribe = subscribeBriefAttachmentCheckpoints(
      'demo-studio',
      'poster-acara',
      event => {
        receivedEvents.push(`${event.replacedFileId ?? 'new'}->${event.claim.fileId}`)
      },
    )

    const claimAOld = {
      claimExpiresAt: new Date(now + 20_000).toISOString(),
      claimToken: 'tok-a-old',
      contentType: 'image/png',
      fileId: 'file-a-old',
      fileName: 'a.png',
      sizeBytes: 1024,
    }
    const claimB = {
      claimExpiresAt: new Date(now + 600_000).toISOString(),
      claimToken: 'tok-b',
      contentType: 'image/png',
      fileId: 'file-b',
      fileName: 'b.png',
      sizeBytes: 2048,
    }
    const claimARefreshed = {
      claimExpiresAt: new Date(now + 600_000).toISOString(),
      claimToken: 'tok-a-refreshed',
      contentType: 'image/png',
      fileId: 'file-a-refreshed',
      fileName: 'a.png',
      sizeBytes: 1024,
    }

    expect(checkpointBriefAttachmentClaim('demo-studio', 'poster-acara', claimAOld, revision)).toBe(
      true,
    )
    expect(checkpointBriefAttachmentClaim('demo-studio', 'poster-acara', claimB, revision)).toBe(
      true,
    )
    expect(
      checkpointBriefAttachmentClaim('demo-studio', 'poster-acara', claimARefreshed, revision, {
        replacedFileId: 'file-a-old',
      }),
    ).toBe(true)

    const restored = loadBriefDraft('demo-studio', 'poster-acara')
    expect(restored?.attachments.map(item => item.fileId)).toStrictEqual([
      'file-a-refreshed',
      'file-b',
    ])
    expect(receivedEvents).toStrictEqual([
      'new->file-a-old',
      'new->file-b',
      'file-a-old->file-a-refreshed',
    ])
    unsubscribe()
  })

  it('persists and reuses UUIDv4 Idempotency-Key for identical payloads, rotates on payload or attachment changes, and clears conditionally', () => {
    const uuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

    const basePayload = {
      answers: [{ questionKey: 'gaya', value: 'Editorial' }],
      attachments: [{ claimToken: 'tok-1', fileId: 'file-1' }],
      clientEmail: 'nala@example.org',
      clientName: 'Nala',
      description: 'Maskot kedai kopi.',
    }

    const first = resolveBriefSubmissionIdempotencyKey(
      'demo-studio',
      'ilustrasi-maskot',
      basePayload,
    )
    expect(first.idempotencyKey).toMatch(uuidV4Pattern)

    // Exact same payload reuses the persisted key
    const retry = resolveBriefSubmissionIdempotencyKey('demo-studio', 'ilustrasi-maskot', {
      ...basePayload,
      answers: [{ questionKey: 'gaya', value: 'Editorial' }],
      attachments: [{ claimToken: 'tok-1', fileId: 'file-1' }],
    })
    expect(retry.idempotencyKey).toBe(first.idempotencyKey)

    // Changing attachment claim rotates to a new UUIDv4 key
    const changedAttachment = resolveBriefSubmissionIdempotencyKey(
      'demo-studio',
      'ilustrasi-maskot',
      {
        ...basePayload,
        attachments: [{ claimToken: 'tok-2', fileId: 'file-2' }],
      },
    )
    expect(changedAttachment.idempotencyKey).toMatch(uuidV4Pattern)
    expect(changedAttachment.idempotencyKey).not.toBe(first.idempotencyKey)

    // Clearing with the old key leaves the newer key intact
    clearBriefSubmissionIdempotencyKeyIfMatches(
      'demo-studio',
      'ilustrasi-maskot',
      first.idempotencyKey,
      first.payloadKey,
    )
    const stillActive = resolveBriefSubmissionIdempotencyKey('demo-studio', 'ilustrasi-maskot', {
      ...basePayload,
      attachments: [{ claimToken: 'tok-2', fileId: 'file-2' }],
    })
    expect(stillActive.idempotencyKey).toBe(changedAttachment.idempotencyKey)

    // Clearing with the matching key removes it so the next submission gets a fresh key
    clearBriefSubmissionIdempotencyKeyIfMatches(
      'demo-studio',
      'ilustrasi-maskot',
      changedAttachment.idempotencyKey,
      changedAttachment.payloadKey,
    )
    const afterClear = resolveBriefSubmissionIdempotencyKey('demo-studio', 'ilustrasi-maskot', {
      ...basePayload,
      attachments: [{ claimToken: 'tok-2', fileId: 'file-2' }],
    })
    expect(afterClear.idempotencyKey).not.toBe(changedAttachment.idempotencyKey)
  })

  it('publishes draft completion events only when clearBriefDraftIfRevisionMatches clears a matching revision', () => {
    const revision = { contentRevision: 4, draftInstanceId: createDraftInstanceId() }
    saveBriefDraft(
      'demo-studio',
      'poster-acara',
      {
        answers: {},
        budgetInput: '',
        clientEmail: 'nala@example.org',
        clientName: 'Nala',
        description: 'Poster akustik.',
        preferredDeadline: '',
      },
      [],
      revision,
    )

    const completions: string[] = []
    const unsubscribe = subscribeBriefDraftCompletions('demo-studio', 'poster-acara', event => {
      completions.push(`${event.revision.draftInstanceId}:${event.receipt.commissionId}`)
    })

    const receipt = {
      commissionId: '20000000-0000-4000-8000-000000009999',
      commissionUrl: '/commissions/20000000-0000-4000-8000-000000009999',
    }

    // Mismatched revision does not clear or publish
    expect(
      clearBriefDraftIfRevisionMatches(
        'demo-studio',
        'poster-acara',
        { ...revision, contentRevision: 3 },
        { receipt, sourceId: 'mount-1' },
      ),
    ).toBe(false)
    expect(completions).toStrictEqual([])

    // Matching revision clears and notifies subscribers
    expect(
      clearBriefDraftIfRevisionMatches('demo-studio', 'poster-acara', revision, {
        receipt,
        sourceId: 'mount-1',
      }),
    ).toBe(true)
    expect(completions).toStrictEqual([`${revision.draftInstanceId}:${receipt.commissionId}`])
    unsubscribe()
  })
})
