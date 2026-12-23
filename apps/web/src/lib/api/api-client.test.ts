import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ApiError,
  createHttpApiTransport,
  createMockApiTransport,
  isApiError,
  mapProblemFieldErrors,
  MOCK_DESIGNER_EMAIL,
  MOCK_DESIGNER_PASSWORD,
  MOCK_DESIGNER_SLUG,
  MOCK_RATE_LIMIT_EMAIL,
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
})
