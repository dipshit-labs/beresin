import type {
  AuthorizedServiceAuthoringRecord,
  LexicalTermsDocument,
  WorkspaceDefaultPolicy,
} from '@/lib/api/service-authoring-v2'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api/problem'
import {
  createServiceAuthoringApiClient,
  DYNAMIC_FIELD_KEYS,
  normalizeServiceAuthoringError,
} from '@/lib/api/service-authoring-v2'
import {
  isValidAuthorizedEffectivePolicy,
  isValidAuthorizedServiceAuthoringRecord,
  isValidAuthorizedServiceRevisionSnapshot,
  isValidCreateWorkspaceServiceRequest,
  isValidEffectivePolicyFieldProvenance,
  isValidPublicEffectivePolicy,
  isValidPublicRequestFormConfiguration,
  isValidPublicResolvedLexicalTermsDocument,
  isValidPublicServiceDetail,
  isValidResolvedLexicalTermsDocument,
  isValidServicePolicyConfiguration,
  isValidServiceRequestFormAuthoringConfig,
  isValidUpdateWorkspaceServicePatch,
  isValidWorkspaceDefaultPolicy,
  isValidWorkspaceDefaultPolicyPatch,
  isValidWorkspaceDefaultPolicyUpdateResult,
  isValidWorkspaceServiceListResponse,
} from '@/lib/api/service-authoring-validators'

import { formatCanonicalIsoMoney, isSupportedIsoCurrency } from './iso-4217'
import {
  makeDynamicFieldNode,
  makeParagraphBlock,
  makeTextNode,
  parseMarkupToInlineNodes,
  resolveLexicalTermsPreview,
  serializeInlineNodesToMarkup,
  validateLexicalTermsDocument,
} from './lexical-terms'
import {
  buildUpdateWorkspaceServicePatch,
  computeProvisionalEstimate,
  draftFromAuthorizedService,
  projectPublicServicePreview,
  resolveUnitAmountBigInt,
  validateServiceDraft,
} from './service-authoring-model'

interface CanonicalExample {
  readonly name: string
  readonly schema: string
  readonly valid: boolean
  readonly value: unknown
}

const examplesPath = resolve(process.cwd(), '../../contracts/http/v2/examples.json')
const allCanonicalExamples = JSON.parse(readFileSync(examplesPath, 'utf8')) as CanonicalExample[]

const lexicalSchemaPath = resolve(
  process.cwd(),
  '../../contracts/service-authoring/v2/schemas/lexical-terms.schema.json',
)
const lexicalTermsSchema = JSON.parse(readFileSync(lexicalSchemaPath, 'utf8')) as {
  readonly $defs: { readonly DynamicFieldKey: { readonly enum: readonly string[] } }
}

const PRODUCTION_SCHEMA_VALIDATORS: Readonly<Record<string, (value: unknown) => boolean>> = {
  AuthorizedEffectivePolicy: isValidAuthorizedEffectivePolicy,
  AuthorizedServiceAuthoringRecord: isValidAuthorizedServiceAuthoringRecord,
  AuthorizedServiceRevisionSnapshot: isValidAuthorizedServiceRevisionSnapshot,
  CreateWorkspaceServiceRequest: isValidCreateWorkspaceServiceRequest,
  EffectivePolicyFieldProvenance: isValidEffectivePolicyFieldProvenance,
  PublicEffectivePolicy: isValidPublicEffectivePolicy,
  PublicRequestFormConfiguration: isValidPublicRequestFormConfiguration,
  PublicResolvedLexicalTermsDocument: isValidPublicResolvedLexicalTermsDocument,
  PublicServiceDetail: isValidPublicServiceDetail,
  ResolvedLexicalTermsDocument: isValidResolvedLexicalTermsDocument,
  ServicePolicyConfiguration: isValidServicePolicyConfiguration,
  ServiceRequestFormAuthoringConfig: isValidServiceRequestFormAuthoringConfig,
  UpdateWorkspaceServiceRequest: isValidUpdateWorkspaceServicePatch,
  WorkspaceDefaultPolicy: isValidWorkspaceDefaultPolicy,
  WorkspaceDefaultPolicyPatch: isValidWorkspaceDefaultPolicyPatch,
  WorkspaceDefaultPolicyUpdateResult: isValidWorkspaceDefaultPolicyUpdateResult,
  WorkspaceServiceListResponse: isValidWorkspaceServiceListResponse,
  LexicalTermsDocument: value => validateLexicalTermsDocument(value) === null,
}

const authoringExamples = allCanonicalExamples.filter(
  item => item.schema in PRODUCTION_SCHEMA_VALIDATORS,
)

describe('M04.4 canonical HTTP v2 accepted and rejected examples via production validators', () => {
  it('loads all 59 canonical HTTP v2 service-authoring and public-service examples from contracts/http/v2/examples.json', () => {
    expect(authoringExamples).toHaveLength(59)
    expect(authoringExamples.filter(x => x.valid)).toHaveLength(21)
    expect(authoringExamples.filter(x => !x.valid)).toHaveLength(38)
  })

  for (const example of authoringExamples) {
    it(`${example.valid ? 'ACCEPT' : 'REJECT'} [${example.schema}] ${example.name}`, () => {
      const validator = PRODUCTION_SCHEMA_VALIDATORS[example.schema]
      expect(validator?.(example.value)).toBe(example.valid)
    })
  }
})

describe('Lexical 5 dynamic fields, markup round-trip, ISO 4217 formatting, and split expression guards', () => {
  it('matches the exact 5 canonical dynamic field keys from lexical-terms.schema.json', () => {
    expect(DYNAMIC_FIELD_KEYS).toEqual(lexicalTermsSchema.$defs.DynamicFieldKey.enum)
    expect(DYNAMIC_FIELD_KEYS).toHaveLength(5)
  })

  it('round-trips safe HTTPS links containing dynamic fields and preserves link metadata', () => {
    const original = [
      makeTextNode('Baca '),
      {
        type: 'link' as const,
        children: [makeTextNode('syarat '), makeDynamicFieldNode('serviceName')],
        rel: 'noreferrer' as const,
        target: null,
        title: 'Panduan lisensi',
        url: 'https://beresin.example/lisensi',
        version: 1 as const,
      },
      makeTextNode(' di sini.'),
    ]
    const markup = serializeInlineNodesToMarkup(original)
    expect(markup).toBe(
      'Baca [syarat [[field:serviceName]]](https://beresin.example/lisensi) di sini.',
    )

    const reparsed = parseMarkupToInlineNodes(markup, 0, original)
    expect(reparsed).toHaveLength(3)
    expect(reparsed[1]).toMatchObject({
      type: 'link',
      rel: 'noreferrer',
      target: null,
      title: 'Panduan lisensi',
      url: 'https://beresin.example/lisensi',
      children: [
        { type: 'text', text: 'syarat ' },
        { type: 'dynamic-field', field: 'serviceName' },
      ],
    })
  })

  it('formats ISO 4217 currencies with exact minor-unit BigInt math and rejects N.A. codes', () => {
    expect(formatCanonicalIsoMoney({ amount: 500_000, currency: 'IDR' })).toBe('IDR 500,000')
    expect(formatCanonicalIsoMoney({ amount: 15_050, currency: 'USD' })).toBe('USD 150.50')
    expect(formatCanonicalIsoMoney({ amount: 500_000, currency: 'IQD' })).toBe('IQD 500.000')
    expect(formatCanonicalIsoMoney({ amount: 500_000, currency: 'KWD' })).toBe('KWD 500.000')
    expect(isSupportedIsoCurrency('XAU')).toBe(false)
    expect(isSupportedIsoCurrency('XXX')).toBe(false)
    expect(isSupportedIsoCurrency('ZZZ')).toBe(false)
  })

  it('rejects split template expressions across adjacent text nodes and link boundaries', () => {
    const splitDoc: LexicalTermsDocument = {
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
            makeTextNode('$'),
            {
              type: 'link',
              rel: 'noopener noreferrer',
              target: '_blank',
              url: 'https://beresin.example/pricing',
              version: 1,
              children: [
                {
                  type: 'text',
                  detail: 0,
                  format: 0,
                  mode: 'normal',
                  style: '',
                  text: '{basePrice * 0.9}',
                  version: 1,
                },
              ],
            },
          ]),
        ],
      },
    }

    const err = validateLexicalTermsDocument(splitDoc)
    expect(err).not.toBeNull()
    expect(err?.code).toBe('invalid_terms_document')
  })

  it('resolves all 5 dynamic fields with exact singular/plural Working Day formatting', () => {
    const doc: LexicalTermsDocument = {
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
            makeDynamicFieldNode('serviceName'),
            makeTextNode(' · '),
            makeDynamicFieldNode('basePrice'),
            makeTextNode(' · '),
            makeDynamicFieldNode('estimatedTurnaroundWorkingDays'),
            makeTextNode(' · '),
            makeDynamicFieldNode('includedRevisionCount'),
            makeTextNode(' · '),
            makeDynamicFieldNode('publicDesignerName'),
          ]),
        ],
      },
    }

    const resolved = resolveLexicalTermsPreview(doc, {
      serviceRevision: 2,
      source: {
        baseEstimatedTurnaroundWorkingDays: 1,
        basePrice: { amount: 500_000, currency: 'IDR' },
        includedRevisionCount: 0,
        publicDesignerName: 'Nadia Studio',
        serviceName: 'Poster Konser A3',
      },
      sourcePolicyRef: {
        id: '01950f42-0000-7000-8000-000000000100',
        kind: 'ServicePolicy',
        revision: 2,
      },
    })

    expect(resolved).toMatchObject({
      ok: true,
      value: {
        renderedPlainText: 'Poster Konser A3 · IDR 500,000 · 1 Working Day · 0 · Nadia Studio',
      },
    })
  })
})

describe('Pricing BigInt rounding, linkedFormChoice preservation, Unicode code points, and public redaction', () => {
  it('computes half-up per-unit percentage rounding without compounding and rejects overflow', () => {
    const unit = resolveUnitAmountBigInt(50_005, {
      unitRule: { basisPoints: 1000, kind: 'percentage' },
    })
    expect(unit).toEqual({ ok: true, unitAmount: 5001 })

    const estimate = computeProvisionalEstimate(
      {
        baseEstimatedTurnaroundWorkingDays: 5,
        basePrice: { amount: 50_005, currency: 'IDR' },
        serviceId: '01950f42-0000-7000-8000-000000000100',
        serviceRevision: 1,
        addOnGroups: [
          {
            groupId: '01950f42-0000-7000-8000-000000000301',
            label: 'Tambahan',
            required: false,
            selectionMode: 'multiple',
            options: [
              {
                additionalTurnaround: { enabled: false },
                addOnId: '01950f42-0000-7000-8000-000000000311',
                defaultQuantity: 1,
                label: 'Variasi pose',
                maxQuantity: 3,
                unitRule: { basisPoints: 1000, kind: 'percentage' },
                visibility: 'client_selectable',
              },
            ],
          },
        ],
      },
      { '01950f42-0000-7000-8000-000000000311': 2 },
    )

    expect(estimate.valid).toBe(true)
    expect(estimate.commitment).toBe('non_binding_estimate')
    expect(estimate.addOnsSubtotal).toBe(10_002)
    expect(estimate.totalAmount).toBe(60_007)
    expect(estimate.additionalWorkingDays).toBe(0)
    expect(estimate.totalWorkingDays).toBe(5)

    const overflow = resolveUnitAmountBigInt(Number.MAX_SAFE_INTEGER, {
      unitRule: { basisPoints: 10_000, kind: 'percentage' },
    })
    expect(overflow.ok).toBe(false)
  })

  it('preserves existing requestFormConfig and linkedFormChoice references and validates Unicode code points', () => {
    const wsDefault = allCanonicalExamples.find(e => e.name === 'Valid WorkspaceDefaultPolicy')
      ?.value as WorkspaceDefaultPolicy
    const baseRecord = allCanonicalExamples.find(
      e => e.name === 'Valid AuthorizedServiceAuthoringRecord',
    )?.value as AuthorizedServiceAuthoringRecord

    const fieldId = '01950f42-0000-7000-8000-000000000201'
    const optionId = '01950f42-0000-7000-8000-000000000211'
    const addOnId = '01950f42-0000-7000-8000-000000000311'

    const recordWithLink: AuthorizedServiceAuthoringRecord = {
      ...baseRecord,
      pricingBasis: {
        ...baseRecord.pricingBasis,
        addOnGroups: [
          {
            groupId: '01950f42-0000-7000-8000-000000000301',
            label: 'Deliverable Extras',
            required: false,
            selectionMode: 'multiple',
            options: [
              {
                additionalTurnaround: { enabled: false },
                addOnId,
                agentGuidance: 'Secret agent note for source files',
                defaultQuantity: 1,
                label: 'Vector source file',
                linkedFormChoice: { fieldId, optionId },
                maxQuantity: 1,
                unitRule: { kind: 'fixed', unitAmount: { amount: 300_000, currency: 'IDR' } },
                visibility: 'client_selectable',
              },
              {
                additionalTurnaround: { enabled: false },
                addOnId: '01950f42-0000-7000-8000-000000000312',
                agentGuidance: 'Secret quote-only guidance',
                defaultQuantity: 1,
                label: 'Internal print coordination',
                maxQuantity: 1,
                unitRule: { kind: 'fixed', unitAmount: { amount: 250_000, currency: 'IDR' } },
                visibility: 'quote_only',
              },
            ],
          },
        ],
      },
      requestForm: {
        schemaVersion: 2,
        serviceId: baseRecord.serviceId,
        serviceRevision: baseRecord.serviceRevision,
        fields: [
          {
            answerType: 'choice',
            fieldId,
            label: 'Butuh file sumber?',
            options: [{ label: 'Ya, sertakan vektor', linkedAddOnId: addOnId, optionId }],
            required: false,
            selectionMode: 'single',
          },
        ],
      },
    }

    const draft = draftFromAuthorizedService(recordWithLink)
    expect(buildUpdateWorkspaceServicePatch(recordWithLink, draft)).toBeNull()

    // 120 Unicode code points using non-BMP glyphs (240 UTF-16 code units) must be accepted
    const unicodeName = '🎨'.repeat(120)
    expect(validateServiceDraft({ ...draft, name: unicodeName }, wsDefault)).toEqual([])
    expect(
      validateServiceDraft({ ...draft, name: `${unicodeName}🎨` }, wsDefault).some(
        issue => issue.pointer === '/name',
      ),
    ).toBe(true)

    const edited = {
      ...draft,
      addOnGroups: draft.addOnGroups.map(g => ({
        ...g,
        options: g.options.map(o =>
          o.addOnId === addOnId
            ? {
                ...o,
                unitRule: {
                  kind: 'fixed' as const,
                  unitAmount: { amount: 350_000, currency: 'IDR' },
                },
              }
            : o,
        ),
      })),
    }

    expect(validateServiceDraft(edited, wsDefault)).toEqual([])
    const patch = buildUpdateWorkspaceServicePatch(recordWithLink, edited)
    expect(patch).not.toBeNull()
    expect(patch?.expectedServiceRevision).toBe(recordWithLink.serviceRevision)
    expect(patch?.addOnGroups?.[0]?.options[0]?.linkedFormChoice).toEqual({ fieldId, optionId })
    expect(patch?.requestFormConfig?.fields).toEqual(recordWithLink.requestForm.fields)

    const publicProjection = projectPublicServicePreview(edited, wsDefault, {
      serviceId: recordWithLink.serviceId,
      serviceRevision: recordWithLink.serviceRevision,
      workspaceIntakeOpen: true,
    })
    const serializedPreview = JSON.stringify(publicProjection)
    expect(serializedPreview).not.toContain('quote_only')
    expect(serializedPreview).not.toContain('Internal print coordination')
    expect(serializedPreview).not.toContain('Secret agent note')
    expect(serializedPreview).not.toContain('Secret quote-only guidance')
    expect(serializedPreview).not.toContain('privatePolicyGuidance')
    expect(serializedPreview).not.toContain('sourcePolicyRef')
    expect(serializedPreview).not.toContain('effectivePolicyRef')
    expect(serializedPreview).not.toContain(recordWithLink.workspaceId)
  })
})

describe('HTTP v2 Service Authoring API client boundary validation and error normalization', () => {
  it('calls real HTTP v2 owner endpoints via shared transport with Idempotency-Key and normalizes 409 revision vs slug and 401 errors', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'about:blank',
          code: 'service_revision_conflict',
          detail: 'expectedServiceRevision 1 does not match current revision 2',
          status: 409,
          title: 'Conflict',
        }),
        {
          status: 409,
          headers: {
            'cache-control': 'no-store',
            'content-type': 'application/problem+json',
          },
        },
      ),
    )

    const client = createServiceAuthoringApiClient({ baseUrl: '/api/v2', fetchImpl: fetchMock })
    let caught: unknown
    try {
      await client.updateWorkspaceService(
        '01950f42-0000-7000-8000-000000000100',
        {
          name: 'Poster Baru',
          expectedServiceRevision: 1,
        },
        { idempotencyKey: 'idem-svc-patch-1' },
      )
    } catch (error) {
      caught = error
    }

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v2/workspace/services/01950f42-0000-7000-8000-000000000100',
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'include',
        method: 'PATCH',
      }),
    )
    const sentInit = fetchMock.mock.calls[0]?.[1]
    const sentHeaders = new Headers(sentInit?.headers)
    expect(sentHeaders.get('Idempotency-Key')).toBe('idem-svc-patch-1')

    const normalized = normalizeServiceAuthoringError(caught)
    expect(normalized.code).toBe('service_revision_conflict')
    expect(normalized.isConflict).toBe(true)
    expect(normalized.isSlugConflict).toBe(false)
    expect(normalized.message).toMatch(/tetap aman/i)

    const slugConflict = normalizeServiceAuthoringError(
      new ApiError({
        code: 'service_slug_conflict',
        detail: 'slug already exists in workspace',
        status: 409,
        title: 'Conflict',
      }),
    )
    expect(slugConflict.code).toBe('service_slug_conflict')
    expect(slugConflict.isConflict).toBe(false)
    expect(slugConflict.isSlugConflict).toBe(true)
    expect(typeof slugConflict.fieldErrors.slug).toBe('string')
    expect((slugConflict.fieldErrors.slug ?? '').length).toBeGreaterThan(0)

    const sessionExpired = normalizeServiceAuthoringError(
      new ApiError({
        code: 'unauthorized',
        status: 401,
        title: 'Unauthorized',
      }),
    )
    expect(sessionExpired.isSessionExpired).toBe(true)
  })

  it('validates server payloads at runtime and rejects malformed or leaked responses', async () => {
    const validWsDefault = allCanonicalExamples.find(
      e => e.name === 'Valid WorkspaceDefaultPolicy',
    )?.value
    const invalidList = allCanonicalExamples.find(
      e => e.schema === 'WorkspaceServiceListResponse' && !e.valid,
    )?.value
    const leakedPublic = allCanonicalExamples.find(
      e => e.schema === 'PublicServiceDetail' && !e.valid,
    )?.value

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(validWsDefault), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(invalidList), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(leakedPublic), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      )

    const client = createServiceAuthoringApiClient({ baseUrl: '/api/v2', fetchImpl: fetchMock })

    const wsDefault = await client.getWorkspaceDefaultPolicy()
    expect(wsDefault.currency).toBe('IDR')

    await expect(client.listWorkspaceServices()).rejects.toMatchObject({
      code: 'invalid_response',
    })
    await expect(
      client.getPublicServiceDetail('nadia-studio', 'poster-konser'),
    ).rejects.toMatchObject({ code: 'invalid_response' })
  })
})
