import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ApiError,
  createHttpApiTransport,
  createMockApiTransport,
  isApiError,
  mapProblemFieldErrors,
  MOCK_CLARIFICATION_COMMISSION_ID,
  MOCK_CLARIFICATION_ID,
  MOCK_CLARIFICATION_TOKEN,
  MOCK_DESIGNER_EMAIL,
  MOCK_DESIGNER_PASSWORD,
  MOCK_DESIGNER_SLUG,
  MOCK_EXPIRED_TOKEN,
  MOCK_PROPOSAL_COMMISSION_ID,
  MOCK_PROPOSAL_TOKEN,
  MOCK_PROPOSAL_VERSION_ID,
  MOCK_RATE_LIMIT_COMMISSION_ID,
  MOCK_RATE_LIMIT_EMAIL,
  MOCK_RATE_LIMIT_TOKEN,
  MOCK_USED_TOKEN,
  normalizeApiError,
  normalizeJsonPointer,
  parseProblemResponse,
  resolveApiMode,
} from './index'

describe('resolveApiMode', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('enables mock mode only when NEXT_PUBLIC_API_MODE is explicitly "mock"', () => {
    expect(resolveApiMode('mock')).toBe('mock')
    expect(resolveApiMode(' MOCK ')).toBe('mock')
    expect(resolveApiMode('live')).toBe('live')
    expect(resolveApiMode('')).toBe('live')
    vi.stubEnv('NEXT_PUBLIC_API_MODE', '')
    expect(resolveApiMode(undefined)).toBe('live')
    expect(resolveApiMode('development')).toBe('live')
  })
})

describe('RFC 9457 Problem parsing and Indonesian normalization', () => {
  it('parses application/problem+json payload with field pointers and Retry-After', async () => {
    const response = new Response(
      JSON.stringify({
        type: 'https://beresin.app/problems/validation',
        code: 'validation_failed',
        detail: 'Field invalid',
        status: 422,
        title: 'Unprocessable Entity',
        errors: [
          { message: 'Slug wajib diisi.', pointer: '/slug' },
          { message: 'Jam selesai harus lebih lambat.', pointer: '/workingHours/0/endTime' },
        ],
      }),
      {
        status: 422,
        headers: {
          'content-type': 'application/problem+json',
          'retry-after': '45',
        },
      },
    )

    const error = await parseProblemResponse(response)
    expect(isApiError(error)).toBe(true)
    expect(error.status).toBe(422)
    expect(error.code).toBe('validation_failed')
    expect(error.retryAfterSeconds).toBe(45)
    expect(mapProblemFieldErrors(error.errors)).toStrictEqual({
      slug: 'Slug wajib diisi.',
      'workingHours.0.endTime': 'Jam selesai harus lebih lambat.',
    })
  })

  it('normalizes JSON pointers safely', () => {
    expect(normalizeJsonPointer('/defaultServicePolicy/includedRevisions')).toBe(
      'defaultServicePolicy.includedRevisions',
    )
    expect(normalizeJsonPointer('/')).toBe('')
  })

  it('normalizes 401 auth errors and 429 rate-limit errors to clear Indonesian messages', () => {
    const authErr = new ApiError({
      code: 'invalid_credentials',
      status: 401,
      title: 'Unauthorized',
    })
    const normalizedAuth = normalizeApiError(authErr, 'auth')
    expect(normalizedAuth.message).toContain('Email atau kata sandi tidak cocok')

    const rateErr = new ApiError({
      code: 'rate_limited',
      retryAfterSeconds: 30,
      status: 429,
      title: 'Too Many Requests',
    })
    const normalizedRate = normalizeApiError(rateErr, 'auth')
    expect(normalizedRate.message).toContain('30 detik')

    const conflictErr = new ApiError({
      code: 'service_slug_conflict',
      status: 409,
      title: 'Conflict',
    })
    expect(normalizeApiError(conflictErr, 'service').message).toContain(
      'Slug layanan sudah digunakan',
    )
  })
})

describe('createHttpApiTransport', () => {
  it('sends credentials: include on authenticated requests and never falls back to mock on failure', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          designerId: '10000000-0000-4000-8000-000000000000',
          email: 'desainer@beresin.app',
          workspaceId: '10000000-0000-4000-8000-000000000001',
        }),
        { headers: { 'content-type': 'application/json' }, status: 200 },
      ),
    )

    const client = createHttpApiTransport({ fetchImpl: fetchMock })
    const session = await client.getDesignerSession()
    expect(session.email).toBe('desainer@beresin.app')
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/designer/session',
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'include',
        method: 'GET',
      }),
    )

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(client.getWorkspace()).rejects.toMatchObject({
      code: 'network_error',
      isNetworkError: true,
      status: 503,
    })
  })

  it('uploads file with PUT and exact presigned headers', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 200 }))

    const client = createHttpApiTransport({ fetchImpl: fetchMock })
    const file = new Blob(['png-bytes'], { type: 'image/png' })
    await client.uploadFileToPresignedUrl(
      {
        expiresAt: '2026-12-23T18:00:00Z',
        fileId: '12000000-0000-4000-8000-000000000099',
        headers: { 'Content-Type': 'image/png', 'x-amz-acl': 'public-read' },
        url: 'https://r2.example.com/upload-1',
      },
      file,
    )

    expect(fetchMock).toHaveBeenCalledWith('https://r2.example.com/upload-1', {
      body: file,
      headers: { 'Content-Type': 'image/png', 'x-amz-acl': 'public-read' },
      method: 'PUT',
    })
  })
})

describe('createMockApiTransport', () => {
  it('enforces auth, generic 401, 429 rate limit, workspace updates, and service sample/archive flows', async () => {
    const mock = createMockApiTransport()

    await expect(mock.getDesignerSession()).rejects.toMatchObject({ status: 401 })

    await expect(
      mock.signInDesigner({ email: 'tidak-ada@beresin.app', password: 'salah' }),
    ).rejects.toMatchObject({ code: 'invalid_credentials', status: 401 })

    await expect(
      mock.signInDesigner({ email: MOCK_RATE_LIMIT_EMAIL, password: 'x' }),
    ).rejects.toMatchObject({ code: 'rate_limited', retryAfterSeconds: 30, status: 429 })

    const session = await mock.signInDesigner({
      email: MOCK_DESIGNER_EMAIL,
      password: MOCK_DESIGNER_PASSWORD,
    })
    expect(session.email).toBe(MOCK_DESIGNER_EMAIL)

    const updatedWorkspace = await mock.updateWorkspace({
      capacitySoftLimit: null,
      currency: 'USD',
      intakeOpen: false,
    })
    expect(updatedWorkspace.currency).toBe('USD')
    expect(updatedWorkspace.capacitySoftLimit).toBeNull()
    expect(updatedWorkspace.intakeOpen).toBe(false)

    const created = await mock.createService({
      basePrice: 12_500,
      commercialUsageFee: { type: 'percentage', basisPoints: 2500 },
      description: 'Ilustrasi ikon kustom untuk produk digital.',
      estimatedTurnaroundDays: 4,
      intakeOpen: true,
      policySelection: { source: 'workspaceDefault' },
      rushFee: null,
      slug: 'ikon-produk',
      title: 'Ikon Produk Digital',
    })
    expect(created.currency).toBe('USD')

    await expect(
      mock.createService({
        basePrice: 5000,
        commercialUsageFee: { type: 'fixed', amount: 1000 },
        description: 'Duplikat slug',
        estimatedTurnaroundDays: 2,
        intakeOpen: true,
        policySelection: { source: 'workspaceDefault' },
        slug: 'ikon-produk',
        title: 'Duplikat',
      }),
    ).rejects.toMatchObject({ code: 'service_slug_conflict', status: 409 })

    await expect(
      mock.createServiceSampleUpload(created.id, {
        // @ts-expect-error testing runtime contract validation against invalid PDF sample upload
        contentType: 'application/pdf',
        fileName: 'portofolio.pdf',
        sizeBytes: 2048,
      }),
    ).rejects.toMatchObject({ code: 'upload_invalid_media_type', status: 422 })

    const pngBlob = new Blob(['png-image-bytes'], { type: 'image/png' })
    const upload = await mock.createServiceSampleUpload(created.id, {
      contentType: 'image/png',
      fileName: 'ikon-01.png',
      sizeBytes: pngBlob.size,
    })

    // Reject mismatched size and mismatched content type without completing the reservation
    await expect(
      mock.uploadFileToPresignedUrl(upload, new Blob(['x'], { type: 'image/png' })),
    ).rejects.toMatchObject({ code: 'upload_incomplete', status: 422 })
    await expect(
      mock.uploadFileToPresignedUrl(upload, new Blob(['png-image-bytes'], { type: 'image/jpeg' })),
    ).rejects.toMatchObject({ code: 'upload_invalid_media_type', status: 422 })
    await expect(
      mock.updateService(created.id, { sampleFileIds: [upload.fileId] }),
    ).rejects.toMatchObject({ code: 'upload_incomplete', status: 422 })

    await mock.uploadFileToPresignedUrl(upload, pngBlob)
    const withSample = await mock.updateService(created.id, { sampleFileIds: [upload.fileId] })
    expect(withSample.samples).toHaveLength(1)

    // Verify seeded SVG sample URLs escape XML ampersands cleanly
    const seededList = await mock.listServices()
    const avatarService = seededList.services.find(item => item.slug === 'ilustrasi-avatar')
    const decodedSvg = decodeURIComponent(avatarService?.samples[0]?.url ?? '')
    expect(decodedSvg).toContain('&amp;')
    expect(decodedSvg).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/)

    const publicBeforeArchive = await mock.getPublicService(MOCK_DESIGNER_SLUG, 'ikon-produk')
    expect(publicBeforeArchive.workspaceIntakeOpen).toBe(false)
    expect(publicBeforeArchive.serviceIntakeOpen).toBe(true)

    await mock.archiveService(created.id)
    await expect(mock.getPublicService(MOCK_DESIGNER_SLUG, 'ikon-produk')).rejects.toMatchObject({
      status: 404,
    })
    const archivedRecord = await mock.getService(created.id)
    expect(archivedRecord.archivedAt).not.toBeNull()
  })

  it('supports D2 HTTP transport private cache: no-store and Problem normalization', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: MOCK_PROPOSAL_COMMISSION_ID,
            serviceTitle: 'Ilustrasi Avatar Karakter',
            status: 'Open',
            brief: {
              answers: [],
              attachments: [],
              clientEmail: 'dina@example.com',
              clientName: 'Dina',
              description: 'Avatar editorial',
              submittedAt: '2026-12-23T10:00:00Z',
              version: 1,
            },
          }),
          { headers: { 'content-type': 'application/json' }, status: 200 },
        ),
      )

    const client = createHttpApiTransport({ fetchImpl: fetchMock })
    await client.verifyGuestClient(MOCK_PROPOSAL_COMMISSION_ID, { token: 'tok-abc' })
    const commission = await client.getGuestCommission(MOCK_PROPOSAL_COMMISSION_ID)

    expect(commission.id).toBe(MOCK_PROPOSAL_COMMISSION_ID)
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `/api/v1/commissions/${MOCK_PROPOSAL_COMMISSION_ID}/verify`,
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'include',
        method: 'POST',
      }),
    )
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `/api/v1/commissions/${MOCK_PROPOSAL_COMMISSION_ID}`,
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'include',
        method: 'GET',
      }),
    )

    const expiredErr = new ApiError({
      code: 'token_expired',
      status: 401,
      title: 'Unauthorized',
    })
    expect(normalizeApiError(expiredErr, 'guest_verify').message).toContain('15 menit')

    const goneErr = new ApiError({
      code: 'gone',
      status: 410,
      title: 'Gone',
    })
    expect(normalizeApiError(goneErr, 'guest_verify').message).toContain('kedaluwarsa')

    const proposalErr = new ApiError({
      code: 'proposal_version_not_valid',
      status: 409,
      title: 'Conflict',
    })
    expect(normalizeApiError(proposalErr, 'proposal').message).toContain('tidak lagi berlaku')
  })

  it('exercises D2 mock end-to-end: brief upload validation, submit, magic-link verification, clarification, and proposal accept/decline', async () => {
    const mock = createMockApiTransport()

    // Unauthenticated guest access must fail with 401
    await expect(mock.getGuestCommission(MOCK_PROPOSAL_COMMISSION_ID)).rejects.toMatchObject({
      status: 401,
    })

    // Reserve a PDF reference upload with special XML characters in filename
    const pdfBlob = new Blob(['%PDF-1.7 sample'], { type: 'application/pdf' })
    const reservation = await mock.createBriefUpload(MOCK_DESIGNER_SLUG, 'ilustrasi-avatar', {
      contentType: 'application/pdf',
      fileName: 'brief <a&b>.pdf',
      sizeBytes: pdfBlob.size,
    })

    // Reject size & type mismatches with 422 without completing upload
    await expect(
      mock.uploadFileToPresignedUrl(
        reservation.upload,
        new Blob(['x'], { type: 'application/pdf' }),
      ),
    ).rejects.toMatchObject({ code: 'upload_incomplete', status: 422 })
    await expect(
      mock.uploadFileToPresignedUrl(
        reservation.upload,
        new Blob(['%PDF-1.7 sample'], { type: 'image/png' }),
      ),
    ).rejects.toMatchObject({ code: 'upload_invalid_media_type', status: 422 })

    await mock.uploadFileToPresignedUrl(reservation.upload, pdfBlob)

    // Submit brief
    const receipt = await mock.submitBrief(MOCK_DESIGNER_SLUG, 'ilustrasi-avatar', {
      answers: [{ questionKey: 'tujuan-penggunaan', value: 'Pribadi' }],
      attachments: [{ claimToken: reservation.claimToken, fileId: reservation.upload.fileId }],
      budget: { amount: 450_000, currency: 'IDR' },
      clientEmail: 'sari@example.com',
      clientName: 'Sari Wulandari',
      description: 'Avatar editorial bergaya hangat untuk profil pribadi.',
      preferredDeadline: '2026-12-30',
    })
    expect(receipt.commissionUrl).toBe(`/commissions/${receipt.commissionId}`)
    expect(receipt.demoVerificationUrl).toContain(
      `/commissions/${receipt.commissionId}/verify?token=`,
    )

    // Extract single-use token and verify
    const issuedToken = new URL(
      `https://beresin.local${receipt.demoVerificationUrl!}`,
    ).searchParams.get('token')!
    await mock.verifyGuestClient(receipt.commissionId, { token: issuedToken })
    // Second use of the same single-use token must fail
    await expect(
      mock.verifyGuestClient(receipt.commissionId, { token: issuedToken }),
    ).rejects.toMatchObject({ code: 'token_used', status: 401 })

    // Verify downloaded attachment escapes XML properly
    const download = await mock.getCommissionFileDownload(
      receipt.commissionId,
      reservation.upload.fileId,
    )
    const decodedSvg = decodeURIComponent(download.url)
    expect(decodedSvg).toContain('&lt;a&amp;b&gt;')

    // Test simulated expired, used, and rate-limited tokens + resend
    await expect(
      mock.verifyGuestClient(MOCK_PROPOSAL_COMMISSION_ID, { token: MOCK_EXPIRED_TOKEN }),
    ).rejects.toMatchObject({ code: 'token_expired', status: 401 })
    await expect(
      mock.verifyGuestClient(MOCK_PROPOSAL_COMMISSION_ID, { token: MOCK_USED_TOKEN }),
    ).rejects.toMatchObject({ code: 'token_used', status: 401 })
    await expect(
      mock.verifyGuestClient(MOCK_PROPOSAL_COMMISSION_ID, { token: MOCK_RATE_LIMIT_TOKEN }),
    ).rejects.toMatchObject({ code: 'rate_limited', retryAfterSeconds: 30, status: 429 })
    await expect(mock.resendGuestVerification(MOCK_RATE_LIMIT_COMMISSION_ID)).rejects.toMatchObject(
      { code: 'rate_limited', retryAfterSeconds: 30, status: 429 },
    )
    // Unknown commission ID returns empty 202 receipt without leaking existence
    expect(
      await mock.resendGuestVerification('99999999-0000-4000-8000-000000000000'),
    ).toStrictEqual({})

    // Clarification flow
    await mock.verifyGuestClient(MOCK_CLARIFICATION_COMMISSION_ID, {
      token: MOCK_CLARIFICATION_TOKEN,
    })
    const replied = await mock.replyToCommissionClarification(MOCK_CLARIFICATION_COMMISSION_ID, {
      clarificationId: MOCK_CLARIFICATION_ID,
      answers: [
        {
          answer: 'Untuk promosi kedai kopi di Instagram dan menu cetak.',
          questionId: '70000000-0000-4000-8000-000000000001',
        },
      ],
    })
    expect(replied.status).toBe('Answered')

    // Proposal accept + idempotency
    await mock.verifyGuestClient(MOCK_PROPOSAL_COMMISSION_ID, { token: MOCK_PROPOSAL_TOKEN })
    const accepted1 = await mock.acceptProposalVersion(
      MOCK_PROPOSAL_COMMISSION_ID,
      MOCK_PROPOSAL_VERSION_ID,
    )
    const accepted2 = await mock.acceptProposalVersion(
      MOCK_PROPOSAL_COMMISSION_ID,
      MOCK_PROPOSAL_VERSION_ID,
    )
    expect(accepted1.agreement.id).toBe(accepted2.agreement.id)
    expect(accepted1.project.status).toBe('To Do')
  })

  it('persists mock commissions, tokens, and verified guest sessions together across reloads when persistSession is true', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        removeItem: (key: string) => {
          storage.delete(key)
        },
        setItem: (key: string, value: string) => {
          storage.set(key, value)
        },
      },
    })
    try {
      const mock1 = createMockApiTransport({ persistSession: true })
      const receipt = await mock1.submitBrief(MOCK_DESIGNER_SLUG, 'ilustrasi-avatar', {
        answers: [{ questionKey: 'tujuan-penggunaan', value: 'Pribadi' }],
        clientEmail: 'reload@example.com',
        clientName: 'Riko Reload',
        description: 'Uji persistensi brief saat muat ulang browser.',
      })

      const token = new URL(
        `https://beresin.local${receipt.demoVerificationUrl!}`,
      ).searchParams.get('token')!
      await mock1.verifyGuestClient(receipt.commissionId, { token })

      // Simulate browser reload with a fresh transport instance
      const mock2 = createMockApiTransport({ persistSession: true })
      const restored = await mock2.getGuestCommission(receipt.commissionId)
      expect(restored.brief.clientName).toBe('Riko Reload')

      // Submitting another brief after reload allocates a distinct Commission ID (no ID reuse)
      const secondReceipt = await mock2.submitBrief(MOCK_DESIGNER_SLUG, 'ilustrasi-avatar', {
        answers: [{ questionKey: 'tujuan-penggunaan', value: 'Pribadi' }],
        clientEmail: 'kedua@example.com',
        clientName: 'Klien Kedua',
        description: 'Brief kedua pasca reload.',
      })
      expect(secondReceipt.commissionId).not.toBe(receipt.commissionId)
      // Unverified second Commission still rejects with 401
      await expect(mock2.getGuestCommission(secondReceipt.commissionId)).rejects.toMatchObject({
        status: 401,
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('forwards Idempotency-Key header in HTTP submitBrief and replays/conflicts consistently in mock submitBrief', async () => {
    const key = '11111111-1111-4111-8111-111111111111'
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          commissionId: '20000000-0000-4000-8000-000000001234',
          commissionUrl: '/commissions/20000000-0000-4000-8000-000000001234',
        }),
        { headers: { 'content-type': 'application/json' }, status: 201 },
      ),
    )

    const http = createHttpApiTransport({ fetchImpl: fetchMock })
    const submission = {
      answers: [{ questionKey: 'tujuan-penggunaan', value: 'Pribadi' }],
      clientEmail: 'nala@example.org',
      clientName: 'Nala',
      description: 'Brief avatar untuk uji header idempotensi.',
    }
    await http.submitBrief(MOCK_DESIGNER_SLUG, 'ilustrasi-avatar', submission, {
      idempotencyKey: key,
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(key)

    const mock = createMockApiTransport()
    const first = await mock.submitBrief(MOCK_DESIGNER_SLUG, 'ilustrasi-avatar', submission, {
      idempotencyKey: key,
    })
    const replay = await mock.submitBrief(MOCK_DESIGNER_SLUG, 'ilustrasi-avatar', submission, {
      idempotencyKey: key,
    })
    expect(replay.commissionId).toBe(first.commissionId)

    await expect(
      mock.submitBrief(
        MOCK_DESIGNER_SLUG,
        'ilustrasi-avatar',
        { ...submission, description: 'Deskripsi berbeda dengan kunci sama.' },
        { idempotencyKey: key },
      ),
    ).rejects.toMatchObject({ code: 'idempotency_key_conflict', status: 409 })
  })
})
