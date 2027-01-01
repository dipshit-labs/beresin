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

import { formatCanonicalIsoMoney, isSupportedIsoCurrency, parseDigitsInput } from './iso-4217'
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
  reconcileServiceDraftWithLatest,
  reconcileWorkspaceDefaultDraftWithLatest,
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

  it('rejects out-of-range digit input instead of clamping to MAX_SAFE_INTEGER', () => {
    const overflow = parseDigitsInput('9007199254740992')
    expect(Number.isSafeInteger(overflow)).toBe(false)
    expect(overflow).not.toBe(Number.MAX_SAFE_INTEGER)

    const wsDefault = allCanonicalExamples.find(e => e.name === 'Valid WorkspaceDefaultPolicy')
      ?.value as WorkspaceDefaultPolicy
    const validRecord = allCanonicalExamples.find(
      e => e.name === 'Valid AuthorizedServiceAuthoringRecord',
    )?.value as AuthorizedServiceAuthoringRecord
    const draft = draftFromAuthorizedService(validRecord)
    const issues = validateServiceDraft(
      { ...draft, basePrice: { amount: overflow, currency: draft.basePrice.currency } },
      wsDefault,
    )
    expect(issues.some(i => i.pointer === '/basePrice/amount')).toBe(true)
  })

  it('preserves link URLs with closing parentheses, literal markup text, and splits >2000 code-point nodes', () => {
    const parenUrl = 'https://example.com/license(v2)'
    const originalNodes = [
      makeTextNode('Literal [[field:serviceName]] and [reference](https://example.com) plus '),
      {
        type: 'link' as const,
        children: [makeTextNode('Read License')],
        rel: 'noreferrer' as const,
        target: null,
        title: 'v2 license',
        url: parenUrl,
        version: 1 as const,
      },
    ]
    const serialized = serializeInlineNodesToMarkup(originalNodes)
    const reparsed = parseMarkupToInlineNodes(`${serialized} edited`, 0, originalNodes)

    expect(reparsed[0]).toMatchObject({
      type: 'text',
      text: 'Literal [[field:serviceName]] and [reference](https://example.com) plus ',
    })
    expect(reparsed[1]).toMatchObject({
      type: 'link',
      rel: 'noreferrer',
      target: null,
      title: 'v2 license',
      url: parenUrl,
    })
    expect(reparsed[2]).toMatchObject({ type: 'text', text: ' edited' })

    // Two adjacent 1,100-code-point text nodes + 1 appended char -> split into <= 2,000 code-point nodes
    const longNodes = [makeTextNode('a'.repeat(1100)), makeTextNode('b'.repeat(1100))]
    const longMarkup = `${serializeInlineNodesToMarkup(longNodes)}c`
    const splitNodes = parseMarkupToInlineNodes(longMarkup, 0, longNodes)
    expect(splitNodes.length).toBe(2)
    expect(splitNodes[0]?.type === 'text' ? Array.from(splitNodes[0].text).length : 0).toBe(2000)
    expect(splitNodes[1]?.type === 'text' ? Array.from(splitNodes[1].text).length : 0).toBe(201)
    const longDoc: LexicalTermsDocument = {
      editor: 'lexical',
      schemaVersion: 1,
      root: {
        type: 'root',
        children: [makeParagraphBlock(splitNodes)],
        direction: 'ltr',
        format: '',
        indent: 0,
        version: 1,
      },
    }
    expect(validateLexicalTermsDocument(longDoc)).toBeNull()
  })

  it('accepts backend-valid large catalog percentage values during authoring validation', () => {
    const wsDefault = allCanonicalExamples.find(e => e.name === 'Valid WorkspaceDefaultPolicy')
      ?.value as WorkspaceDefaultPolicy
    const validRecord = allCanonicalExamples.find(
      e => e.name === 'Valid AuthorizedServiceAuthoringRecord',
    )?.value as AuthorizedServiceAuthoringRecord
    const draft = draftFromAuthorizedService(validRecord)
    const hugeBaseDraft = {
      ...draft,
      basePrice: { amount: 1_000_000_000_000, currency: wsDefault.currency },
      addOnGroups: [
        {
          groupId: '50000000-0000-4000-8000-000000000099',
          label: 'Private group',
          required: false,
          selectionMode: 'single' as const,
          options: [
            {
              additionalTurnaround: { enabled: false as const },
              addOnId: '60000000-0000-4000-8000-000000000099',
              defaultQuantity: 1 as const,
              label: 'Huge quote only',
              maxQuantity: 1,
              unitRule: { basisPoints: 10_000, kind: 'percentage' as const },
              visibility: 'quote_only' as const,
            },
          ],
        },
      ],
    }
    const issues = validateServiceDraft(hugeBaseDraft, wsDefault)
    expect(issues.some(i => i.code === 'pricing_calculation_overflow')).toBe(false)
    expect(issues).toEqual([])
  })

  it('reconciles 409 conflicts by preserving untouched server changes and flagging overlapping edits', () => {
    const wsDefault = allCanonicalExamples.find(e => e.name === 'Valid WorkspaceDefaultPolicy')
      ?.value as WorkspaceDefaultPolicy
    const validRecord = allCanonicalExamples.find(
      e => e.name === 'Valid AuthorizedServiceAuthoringRecord',
    )?.value as AuthorizedServiceAuthoringRecord

    const latestRecord: AuthorizedServiceAuthoringRecord = {
      ...validRecord,
      serviceAgentGuidance: 'Updated server guidance from Tab 2',
      serviceRevision: validRecord.serviceRevision + 1,
    }
    const localDraft = {
      ...draftFromAuthorizedService(validRecord),
      name: 'Edited Name from Tab 1',
    }
    const reconciled = reconcileServiceDraftWithLatest(validRecord, latestRecord, localDraft)
    expect(reconciled.collidingFields).toEqual([])
    expect(reconciled.adoptedServerFields).toContain('serviceAgentGuidance')
    expect(reconciled.mergedDraft.name).toBe('Edited Name from Tab 1')
    expect(reconciled.mergedDraft.serviceAgentGuidance).toBe('Updated server guidance from Tab 2')

    const retryPatch = buildUpdateWorkspaceServicePatch(latestRecord, reconciled.mergedDraft)
    expect(retryPatch).toEqual({
      name: 'Edited Name from Tab 1',
      expectedServiceRevision: latestRecord.serviceRevision,
    })

    // Workspace default reconciliation preserves concurrent privatePolicyGuidance & termsDocument
    const latestWs: WorkspaceDefaultPolicy = {
      ...wsDefault,
      policyRevision: wsDefault.policyRevision + 1,
      privatePolicyGuidance: 'Server updated rush policy',
    }
    const wsReconciled = reconcileWorkspaceDefaultDraftWithLatest(wsDefault, latestWs, {
      includedRevisionCount: wsDefault.includedRevisionCount,
      offeredUsageRights: wsDefault.offeredUsageRights,
      privatePolicyGuidance: wsDefault.privatePolicyGuidance ?? '',
      publicDesignerName: 'Local Designer Rename',
      termsDocument: wsDefault.termsDocument,
    })
    expect(wsReconciled.collidingFields).toEqual([])
    expect(wsReconciled.adoptedServerFields).toContain('privatePolicyGuidance')
    expect(wsReconciled.mergedDraft.privatePolicyGuidance).toBe('Server updated rush policy')
    expect(wsReconciled.mergedDraft.publicDesignerName).toBe('Local Designer Rename')
  })

  it('rejects malformed AuthorizedServiceAuthoringRecord and AuthorizedServiceRevisionSnapshot payloads', () => {
    const validRecord = allCanonicalExamples.find(
      e => e.name === 'Valid AuthorizedServiceAuthoringRecord',
    )?.value as Record<string, unknown>
    expect(isValidAuthorizedServiceAuthoringRecord(validRecord)).toBe(true)

    const missingName = { ...validRecord }
    delete missingName.name
    expect(isValidAuthorizedServiceAuthoringRecord(missingName)).toBe(false)

    const missingAddOnGroups = {
      ...validRecord,
      pricingBasis: {
        ...(validRecord.pricingBasis as Record<string, unknown>),
      },
    }
    delete (missingAddOnGroups.pricingBasis as Record<string, unknown>).addOnGroups
    expect(isValidAuthorizedServiceAuthoringRecord(missingAddOnGroups)).toBe(false)

    const validSnap = allCanonicalExamples.find(
      e => e.name === 'Valid AuthorizedServiceRevisionSnapshot for historical revision 1',
    )?.value as Record<string, unknown>
    expect(isValidAuthorizedServiceRevisionSnapshot(validSnap)).toBe(true)

    const missingSnapPricing = { ...validSnap }
    delete missingSnapPricing.pricingBasis
    expect(isValidAuthorizedServiceRevisionSnapshot(missingSnapPricing)).toBe(false)
  })

  it('returns an invalid estimate without throwing RangeError when base price overflows to Infinity', () => {
    const infinitePrice = parseDigitsInput('9'.repeat(309))
    expect(infinitePrice).toBe(Number.POSITIVE_INFINITY)
    expect(Number.isFinite(infinitePrice)).toBe(false)

    const validRecord = allCanonicalExamples.find(
      e => e.name === 'Valid AuthorizedServiceAuthoringRecord',
    )?.value as AuthorizedServiceAuthoringRecord
    const wsDefault = allCanonicalExamples.find(e => e.name === 'Valid WorkspaceDefaultPolicy')
      ?.value as WorkspaceDefaultPolicy
    const draft = {
      ...draftFromAuthorizedService(validRecord),
      basePrice: { amount: infinitePrice, currency: wsDefault.currency },
    }
    const preview = projectPublicServicePreview(draft, wsDefault, {
      serviceId: validRecord.serviceId,
      serviceRevision: validRecord.serviceRevision,
      workspaceIntakeOpen: true,
    })
    const estimate = computeProvisionalEstimate(preview.pricingBasis, {})
    expect(estimate.valid).toBe(false)
    expect(estimate.totalAmount).toBe(0)
    expect(estimate.issues.length).toBeGreaterThan(0)
  })

  it('accepts unbounded add-on label, description, and guidance lengths matching OpenAPI and Go validate.go', () => {
    const wsDefault = allCanonicalExamples.find(e => e.name === 'Valid WorkspaceDefaultPolicy')
      ?.value as WorkspaceDefaultPolicy
    const validRecord = allCanonicalExamples.find(
      e => e.name === 'Valid AuthorizedServiceAuthoringRecord',
    )?.value as AuthorizedServiceAuthoringRecord

    const longAddOnRecord: AuthorizedServiceAuthoringRecord = {
      ...validRecord,
      pricingBasis: {
        ...validRecord.pricingBasis,
        agentGuidance: 'P'.repeat(4001),
        addOnGroups: [
          {
            groupId: '50000000-0000-4000-8000-000000000088',
            label: 'G'.repeat(121),
            required: false,
            selectionMode: 'single',
            options: [
              {
                additionalTurnaround: { enabled: false },
                addOnId: '60000000-0000-4000-8000-000000000088',
                agentGuidance: 'A'.repeat(4001),
                defaultQuantity: 1,
                description: 'D'.repeat(301),
                label: 'L'.repeat(121),
                maxQuantity: 1,
                unitRule: { kind: 'fixed', unitAmount: { amount: 100000, currency: 'IDR' } },
                visibility: 'client_selectable',
              },
            ],
          },
        ],
      },
    }

    expect(isValidAuthorizedServiceAuthoringRecord(longAddOnRecord)).toBe(true)
    expect(isValidWorkspaceServiceListResponse({ items: [longAddOnRecord] })).toBe(true)

    // Unrelated name edit on a service with a 301-character add-on description must remain savable
    const renamedDraft = {
      ...draftFromAuthorizedService(longAddOnRecord),
      name: 'Poster Revisi Nama Saja',
    }
    expect(validateServiceDraft(renamedDraft, wsDefault)).toEqual([])

    // Blank label or invalid pricing is still rejected
    const blankOptionLabel = structuredClone(longAddOnRecord)
    ;(blankOptionLabel.pricingBasis.addOnGroups[0]!.options[0] as { label: string }).label = '   '
    expect(isValidAuthorizedServiceAuthoringRecord(blankOptionLabel)).toBe(false)
  })

  it('escapes link-like and dynamic-field-like literal markup split across adjacent text nodes', () => {
    const splitLinkNodes = [
      makeTextNode('See '),
      makeTextNode('[reference]'),
      makeTextNode('(https://example.com) and '),
      makeTextNode('[[field:'),
      makeTextNode('serviceName]]'),
    ]
    const serialized = serializeInlineNodesToMarkup(splitLinkNodes)
    const reparsed = parseMarkupToInlineNodes(`${serialized} tail`, 0, splitLinkNodes)
    expect(reparsed).toEqual([
      makeTextNode('See [reference](https://example.com) and [[field:serviceName]] tail'),
    ])

    // Split literal dynamic-field syntax inside a link label must also stay literal
    const linkWithSplitLiteral = [
      {
        type: 'link' as const,
        children: [makeTextNode('Ref [[field:'), makeTextNode('serviceName]]')],
        rel: 'noopener noreferrer' as const,
        target: '_blank' as const,
        url: 'https://example.com/docs',
        version: 1 as const,
      },
    ]
    const linkMarkup = serializeInlineNodesToMarkup(linkWithSplitLiteral)
    const reparsedLink = parseMarkupToInlineNodes(linkMarkup, 0, linkWithSplitLiteral)
    expect(reparsedLink[0]).toMatchObject({
      type: 'link',
      children: [makeTextNode('Ref [[field:serviceName]]')],
      url: 'https://example.com/docs',
    })
  })

  it('preserves link URLs with unmatched opening parentheses and trailing backslashes before delimiters', () => {
    const unmatchedOpenUrl = 'https://example.com/license(v2'
    const openParenLinkNodes = [
      {
        type: 'link' as const,
        children: [makeTextNode('Open Paren License')],
        rel: 'noreferrer' as const,
        target: null,
        title: 'open paren',
        url: unmatchedOpenUrl,
        version: 1 as const,
      },
    ]
    const openParenMarkup = serializeInlineNodesToMarkup(openParenLinkNodes)
    const reparsedOpenParen = parseMarkupToInlineNodes(
      `${openParenMarkup} suffix`,
      0,
      openParenLinkNodes,
    )
    expect(reparsedOpenParen[0]).toMatchObject({
      type: 'link',
      rel: 'noreferrer',
      target: null,
      title: 'open paren',
      url: unmatchedOpenUrl,
    })
    expect(reparsedOpenParen[1]).toEqual(makeTextNode(' suffix'))

    // Odd and even trailing backslashes before dynamic-field, before link, inside link label, and plain text
    const backslashNodes = [
      makeTextNode('C:\\temp and Path\\'),
      makeDynamicFieldNode('serviceName'),
      makeTextNode(' and Path\\\\'),
      makeDynamicFieldNode('basePrice'),
      makeTextNode(' beforeLink\\'),
      {
        type: 'link' as const,
        rel: 'noopener noreferrer' as const,
        target: '_blank' as const,
        url: 'https://example.com/path',
        version: 1 as const,
        children: [
          makeTextNode('Dir\\'),
          makeDynamicFieldNode('publicDesignerName'),
          makeTextNode(' end\\'),
        ],
      },
      makeTextNode(' tail\\'),
    ]
    const backslashMarkup = serializeInlineNodesToMarkup(backslashNodes)
    const reparsedBackslashes = parseMarkupToInlineNodes(backslashMarkup, 0, backslashNodes)
    expect(reparsedBackslashes).toEqual(backslashNodes)
  })
})
