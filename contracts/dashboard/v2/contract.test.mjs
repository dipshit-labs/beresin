import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))
const contractDir = new URL('./', import.meta.url)

function readJson(relativePath, base = contractDir) {
  return JSON.parse(readFileSync(new URL(relativePath, base), 'utf8'))
}

function loadBundledOpenApi(relativePath) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        redocly,
        'bundle',
        '--config',
        fileURLToPath(new URL('../../http/redocly.yaml', contractDir)),
        fileURLToPath(new URL(relativePath, contractDir)),
        '--ext',
        'json',
        '--component-renaming-conflicts-severity=error',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ),
  )
}

const dashboardSchema = readJson('./schemas/dashboard.schema.json')
const conformance = readJson('./conformance-cases.json')
const dashboardBundle = loadBundledOpenApi('./openapi.yaml')

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)

for (const [slug, relativeDir] of [
  ['messaging', '../../messaging/v2/schemas/'],
  ['service-authoring', '../../service-authoring/v2/schemas/'],
  ['public-storefront', '../../public-storefront/v2/schemas/'],
]) {
  const dir = new URL(relativeDir, contractDir)
  for (const file of globSync('*.schema.json', { cwd: fileURLToPath(dir) })) {
    const schema = readJson(file, dir)
    ajv.addSchema(schema)
    ajv.addSchema(schema, `https://schemas.beresin.example/${slug}/v2/schemas/${file}`)
  }
}

ajv.addSchema(dashboardSchema)

function getValidator(defName) {
  const uri = `${dashboardSchema.$id}#/$defs/${defName}`
  const validate = ajv.getSchema(uri)
  assert.ok(validate, `Missing validator for ${uri}`)
  return validate
}

function assertValid(defName, value, label = defName) {
  const validate = getValidator(defName)
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`)
}

function assertRejected(defName, value, label = defName) {
  const validate = getValidator(defName)
  assert.equal(validate(value), false, `${label} should be rejected`)
}

function assertNoLeaks(payload, label) {
  const text = JSON.stringify(payload)
  for (const forbidden of conformance.forbiddenLeakStrings) {
    assert.equal(text.includes(forbidden), false, `${label} leaked "${forbidden}"`)
  }
}

function assertProposalDecisionIdentity(item, label) {
  if (!item.latestProposalDecision) {
    return
  }
  assert.equal(
    item.latestProposalDecision.proposalVersionId,
    item.latestProposal?.proposalVersionId,
    `${label}: latestProposalDecision must point to matching Proposal Version`,
  )
  assert.equal(
    item.latestProposalDecision.version,
    item.latestProposal?.version,
    `${label}: latestProposalDecision version must match latestProposal version`,
  )
  assert.ok(
    Date.parse(item.latestProposalDecision.declinedAt) < Date.parse(item.latestProposal.expiresAt),
    `${label}: latestProposalDecision declinedAt must precede latestProposal expiresAt`,
  )
}

function assertPageBound(response, label) {
  assert.ok(
    response.items.length <= response.page.limit,
    `${label}: items length must not exceed page.limit`,
  )
}

function assertInboxCrossFieldInvariants(response, label) {
  assertPageBound(response, label)

  for (const item of response.items) {
    if (response.appliedFilters.view !== 'all') {
      assert.equal(
        item.inboxGroup,
        response.appliedFilters.view,
        `${label}: item inboxGroup must match appliedFilters.view`,
      )
    }
    if (response.appliedFilters.waitingReason !== 'all') {
      assert.equal(
        item.waitingReason,
        response.appliedFilters.waitingReason,
        `${label}: item waitingReason must match appliedFilters.waitingReason`,
      )
    }
    assert.equal(
      item.destinationPath,
      `/workspace/inbox/${item.commissionId}`,
      `${label}: destinationPath must match commissionId`,
    )
    if (item.project) {
      assert.equal(
        item.project.destinationPath,
        `/workspace/projects/${item.project.projectId}`,
        `${label}: project destinationPath must match projectId`,
      )
    }
    if (item.hold?.status === 'Active') {
      assert.equal(
        item.hold.proposalVersionId,
        item.latestProposal?.proposalVersionId,
        `${label}: Active Hold must reference latest Valid Proposal Version`,
      )
    }
    assertProposalDecisionIdentity(item, label)
  }

  const { counts } = response
  assert.equal(
    counts.all,
    counts.actionRequired + counts.waitingClarification + counts.waitingProposal + counts.history,
    `${label}: counts.all must equal sum of disjoint groups`,
  )
  assert.ok(
    counts.failedAnalyses + counts.followUpsSuggested <= counts.actionRequired,
    `${label}: failed + follow-up counts must not exceed actionRequired`,
  )
}

test('1. OpenAPI 3.1 fragment bundles cleanly with no-store headers and read-only scope', () => {
  const paths = Object.keys(dashboardBundle.paths).sort()
  assert.deepStrictEqual(paths, ['/dashboard/commissions', '/workspace/inbox'])

  for (const path of paths) {
    const methods = Object.keys(dashboardBundle.paths[path])
    assert.deepStrictEqual(methods, ['get'], `${path} must only expose GET read operation`)

    const op = dashboardBundle.paths[path].get
    for (const [status, rawResponse] of Object.entries(op.responses)) {
      const response = rawResponse.$ref
        ? dashboardBundle.components.responses[rawResponse.$ref.split('/').at(-1)]
        : rawResponse
      const cacheHeader = response.headers?.['Cache-Control']
      const resolvedHeader = cacheHeader?.$ref
        ? dashboardBundle.components.headers[cacheHeader.$ref.split('/').at(-1)]
        : cacheHeader
      assert.equal(
        resolvedHeader?.required,
        true,
        `${path} ${status} must require Cache-Control header`,
      )
      assert.equal(
        resolvedHeader?.schema?.const,
        'no-store',
        `${path} ${status} must send Cache-Control: no-store`,
      )
    }
  }

  assert.equal(
    dashboardBundle.paths['/dashboard/commissions'].get.operationId,
    'listClientDashboardCommissions',
  )
  assert.equal(
    dashboardBundle.paths['/workspace/inbox'].get.operationId,
    'listWorkspaceInboxCommissions',
  )
  assert.ok(dashboardBundle.paths['/workspace/inbox'].get.responses['403'])
  assert.equal(dashboardBundle.paths['/dashboard/commissions'].get.responses['403'], undefined)
})

test('2. Every Dashboard schema compiles strictly and validates valid empty, multi-Designer, and paginated reads', () => {
  for (const defName of Object.keys(dashboardSchema.$defs)) {
    assert.ok(getValidator(defName), `Failed to compile $defs/${defName}`)
  }

  for (const [name, query] of Object.entries(conformance.validQueries)) {
    const schemaName = name.startsWith('dashboard') ? 'ClientDashboardQuery' : 'InboxQuery'
    assertValid(schemaName, query, name)
  }

  for (const [name, payload] of Object.entries(conformance.validDashboardResponses)) {
    assertValid('ClientDashboardResponse', payload, name)
    assertNoLeaks(payload, name)
    assertPageBound(payload, name)
    for (const item of payload.items) {
      if (payload.appliedFilters.scope !== 'all') {
        assert.equal(
          item.activityState,
          payload.appliedFilters.scope,
          `${name}: item activityState must match appliedFilters.scope`,
        )
      }
      assert.equal(
        item.destinationPath,
        `/commissions/${item.commissionId}`,
        `${name}: Client destinationPath must stay stable at /commissions/{commissionId}`,
      )
      assertProposalDecisionIdentity(item, name)
    }
  }

  const multi = conformance.validDashboardResponses.multiDesignerActiveAndHistory
  const designers = new Set(multi.items.map(item => item.designer.publicDisplayName))
  assert.equal(designers.size, 2, 'Fixture must span two Designers')
  assert.deepStrictEqual(
    new Set(multi.items.map(item => item.clientState)),
    new Set([
      'clarification_needed',
      'proposal_pending',
      'changes_requested',
      'proposal_declined',
      'agreed',
      'completed',
      'closed',
      'awaiting_designer',
    ]),
  )
  assert.equal(
    conformance.validDashboardResponses.emptyClientWithoutWorkspace.items.length,
    0,
    'Empty Dashboard must return empty array',
  )
})

test('3. Valid Inbox reads separate action queue, failed analyses, follow-ups, distinct waiting reasons, and agreed history', () => {
  for (const [name, payload] of Object.entries(conformance.validInboxResponses)) {
    assertValid('WorkspaceInboxResponse', payload, name)
    assertNoLeaks(payload, name)
    assertInboxCrossFieldInvariants(payload, name)
  }

  const actionItems = conformance.validInboxResponses.defaultActionRequired.items
  assert.equal(
    actionItems.every(item => item.inboxGroup === 'action_required'),
    true,
  )
  assert.equal(
    actionItems.some(item => item.actionReason === 'analysis_failed'),
    true,
  )
  assert.equal(
    actionItems.some(item => item.actionReason === 'follow_up_suggested'),
    true,
  )
  assert.equal(
    actionItems.some(item => item.actionReason === 'changes_requested'),
    true,
  )
  assert.equal(
    actionItems.some(item => item.actionReason === 'proposal_declined'),
    true,
  )
  assert.equal(
    actionItems.every(item => !['Agreed', 'Completed', 'Closed'].includes(item.commissionStatus)),
    true,
    'Agreed, Completed, and Closed Commissions must stay out of action_required',
  )

  const waiting = conformance.validInboxResponses.waitingClientSeparated.items
  assert.deepStrictEqual(waiting.map(item => item.waitingReason).sort(), [
    'waiting_clarification',
    'waiting_proposal',
  ])

  const history = conformance.validInboxResponses.historyView.items
  assert.deepStrictEqual(history.map(item => item.commissionStatus).sort(), [
    'Agreed',
    'Closed',
    'Completed',
  ])
  assert.equal(
    history.every(
      item =>
        item.inboxGroup === 'history' && item.actionReason === null && item.waitingReason === null,
    ),
    true,
  )

  for (const [name, problem] of Object.entries(conformance.validProblemResponses)) {
    assertValid('Problem', problem, name)
    assertNoLeaks(problem, name)
  }
})

test('4. Query schemas reject scoping overrides, invalid limits, unsafe cursors, and mismatched waiting filters', () => {
  for (const { name, schema, value } of conformance.rejectedQueries) {
    assertRejected(schema, value, name)
  }
})

test('5. Client Dashboard rejects private Designer leaks, bad destinations, and contradictory lifecycle states', () => {
  const base = conformance.validDashboardResponses.multiDesignerActiveAndHistory
  const clarificationItem = base.items.find(item => item.clientState === 'clarification_needed')
  const proposalItem = base.items.find(item => item.clientState === 'proposal_pending')
  const changesItem = base.items.find(item => item.clientState === 'changes_requested')
  const agreedItem = base.items.find(item => item.clientState === 'agreed')
  const completedItem = base.items.find(item => item.clientState === 'completed')
  const closedItem = base.items.find(item => item.clientState === 'closed')

  const rejectedDashboardCases = [
    ['workspaceId leaked on response', { ...base, workspaceId: conformance.fixtures.workspaceAId }],
    [
      'clientAccountId leaked on item',
      {
        ...base,
        items: [{ ...clarificationItem, clientAccountId: conformance.fixtures.clientAccountId }],
      },
    ],
    [
      'private analysis leaked on item',
      {
        ...base,
        items: [
          {
            ...clarificationItem,
            analysis: { runId: '80000000-0000-4000-8000-000000000099', status: 'Failed' },
          },
        ],
      },
    ],
    [
      'private draft leaked on item',
      {
        ...base,
        items: [{ ...proposalItem, draft: { draftRevision: 1 } }],
      },
    ],
    [
      'private hold leaked on item',
      {
        ...base,
        items: [{ ...proposalItem, hold: { status: 'Active' } }],
      },
    ],
    [
      'designer workspace destination leaked to Client',
      {
        ...base,
        items: [
          {
            ...clarificationItem,
            destinationPath: `/workspace/inbox/${clarificationItem.commissionId}`,
          },
        ],
      },
    ],
    [
      'unpublished Designer profile exposes profilePath',
      {
        ...base,
        items: [
          {
            ...proposalItem,
            designer: {
              profilePath: '/designers/studio-raka',
              profilePublished: false,
              publicDisplayName: 'Studio Raka',
            },
          },
        ],
      },
    ],
    [
      'published Designer profile omits profilePath',
      {
        ...base,
        items: [
          {
            ...clarificationItem,
            designer: {
              profilePath: null,
              profilePublished: true,
              publicDisplayName: 'Aksara Rupa',
            },
          },
        ],
      },
    ],
    [
      'clarification_needed missing pendingClarification',
      {
        ...base,
        items: [{ ...clarificationItem, pendingClarification: null }],
      },
    ],
    [
      'proposal_pending with Expired proposal',
      {
        ...base,
        items: [
          {
            ...proposalItem,
            latestProposal: { ...proposalItem.latestProposal, status: 'Expired' },
          },
        ],
      },
    ],
    [
      'changes_requested missing note',
      {
        ...base,
        items: [
          {
            ...changesItem,
            latestProposalDecision: {
              decision: 'RequestChanges',
              declinedAt: changesItem.latestProposalDecision.declinedAt,
              proposalVersionId: changesItem.latestProposalDecision.proposalVersionId,
              version: changesItem.latestProposalDecision.version,
            },
          },
        ],
      },
    ],
    [
      'agreed marked active instead of history',
      {
        ...base,
        items: [{ ...agreedItem, activityState: 'active' }],
      },
    ],
    [
      'completed with non-Completed project status',
      {
        ...base,
        items: [{ ...completedItem, project: { ...completedItem.project, status: 'In Review' } }],
      },
    ],
    [
      'hasMore true with null nextCursor',
      {
        ...base,
        page: { hasMore: true, limit: 20, nextCursor: null },
      },
    ],
    [
      'hasMore false with non-null nextCursor',
      {
        ...base,
        page: { hasMore: false, limit: 20, nextCursor: 'cur_stale_token' },
      },
    ],
    [
      '51 items exceeds page size bound',
      {
        ...base,
        page: { ...base.page, limit: 50 },
        items: Array.from({ length: 51 }, (_, index) => {
          const commissionId = `40000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
          return {
            ...clarificationItem,
            commissionId,
            destinationPath: `/commissions/${commissionId}`,
          }
        }),
      },
    ],
    [
      'history scope includes active Open item',
      {
        ...base,
        appliedFilters: { scope: 'history' },
      },
    ],
    [
      'active scope includes history item',
      {
        ...base,
        appliedFilters: { scope: 'active' },
      },
    ],
    [
      'closed Commission with Valid proposal',
      {
        ...base,
        items: [
          { ...closedItem, latestProposal: { ...proposalItem.latestProposal, status: 'Valid' } },
        ],
      },
    ],
    [
      'closed Commission with Accepted proposal',
      {
        ...base,
        items: [
          { ...closedItem, latestProposal: { ...agreedItem.latestProposal, status: 'Accepted' } },
        ],
      },
    ],
  ]

  for (const [label, payload] of rejectedDashboardCases) {
    assertRejected('ClientDashboardResponse', payload, label)
  }
})

test('6. Designer Inbox rejects agreed items in action queue, merged waiting states, unsafe failures, and invalid holds', () => {
  const actionResp = conformance.validInboxResponses.defaultActionRequired
  const waitingResp = conformance.validInboxResponses.waitingClientSeparated
  const historyResp = conformance.validInboxResponses.historyView
  const waitingFilteredResp = conformance.validInboxResponses.waitingClarificationFiltered

  const failedItem = actionResp.items.find(item => item.actionReason === 'analysis_failed')
  const followUpItem = actionResp.items.find(item => item.actionReason === 'follow_up_suggested')
  const draftReadyItem = actionResp.items.find(item => item.actionReason === 'draft_ready')
  const waitingClarification = waitingResp.items.find(
    item => item.waitingReason === 'waiting_clarification',
  )
  const waitingProposal = waitingResp.items.find(item => item.waitingReason === 'waiting_proposal')
  const agreedItem = historyResp.items.find(item => item.commissionStatus === 'Agreed')
  const closedItem = historyResp.items.find(item => item.commissionStatus === 'Closed')

  const rejectedInboxCases = [
    [
      'Agreed Commission placed in action_required',
      {
        ...actionResp,
        items: [{ ...agreedItem, actionReason: 'draft_ready', inboxGroup: 'action_required' }],
      },
    ],
    [
      'waiting_clarification missing pendingClarification',
      {
        ...waitingResp,
        items: [{ ...waitingClarification, pendingClarification: null }],
      },
    ],
    [
      'waiting_proposal with pendingClarification also set',
      {
        ...waitingResp,
        items: [
          {
            ...waitingProposal,
            pendingClarification: waitingClarification.pendingClarification,
          },
        ],
      },
    ],
    [
      'waiting_proposal with non-Valid proposal',
      {
        ...waitingResp,
        items: [
          {
            ...waitingProposal,
            latestProposal: { ...waitingProposal.latestProposal, status: 'Expired' },
          },
        ],
      },
    ],
    [
      'analysis_failed with raw provider error message',
      {
        ...actionResp,
        items: [
          {
            ...failedItem,
            analysis: {
              ...failedItem.analysis,
              failure: {
                code: 'RetryExhausted',
                retryable: false,
                safeMessage: 'Upstream Anthropic ECONNRESET stack trace',
              },
            },
          },
        ],
      },
    ],
    [
      'RetryExhausted marked retryable true',
      {
        ...actionResp,
        items: [
          {
            ...failedItem,
            analysis: {
              ...failedItem.analysis,
              failure: {
                code: 'RetryExhausted',
                retryable: true,
                safeMessage: 'Analysis could not finish. You can continue manually.',
              },
            },
          },
        ],
      },
    ],
    [
      'follow_up_suggested on invalidated run',
      {
        ...actionResp,
        items: [
          {
            ...followUpItem,
            analysis: { ...followUpItem.analysis, invalidated: true },
          },
        ],
      },
    ],
    [
      'follow_up_suggested with zero suggested questions',
      {
        ...actionResp,
        items: [
          {
            ...followUpItem,
            analysis: { ...followUpItem.analysis, suggestedFollowUpCount: 0 },
          },
        ],
      },
    ],
    [
      'Closed Commission carrying Active hold',
      {
        ...historyResp,
        items: [
          {
            ...closedItem,
            hold: { ...waitingProposal.hold, status: 'Active' },
          },
        ],
      },
    ],
    [
      'appliedFilters sets waitingReason outside waiting_client',
      {
        ...actionResp,
        appliedFilters: {
          view: 'action_required',
          waitingReason: 'waiting_proposal',
        },
      },
    ],
    [
      'Client destination leaked inside Inbox item',
      {
        ...actionResp,
        items: [
          {
            ...failedItem,
            destinationPath: `/commissions/${failedItem.commissionId}`,
          },
        ],
      },
    ],
    [
      '51 items exceeds page size bound',
      {
        ...actionResp,
        page: { ...actionResp.page, limit: 50 },
        items: Array.from({ length: 51 }, (_, index) => {
          const commissionId = `41000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
          return {
            ...failedItem,
            commissionId,
            destinationPath: `/workspace/inbox/${commissionId}`,
          }
        }),
      },
    ],
    [
      'waitingReason filter disagrees with returned item',
      {
        ...waitingFilteredResp,
        appliedFilters: {
          view: 'waiting_client',
          waitingReason: 'waiting_proposal',
        },
      },
    ],
    [
      'history view includes action_required item',
      {
        ...actionResp,
        appliedFilters: {
          view: 'history',
          waitingReason: 'all',
        },
      },
    ],
    [
      'waiting_client view includes history item',
      {
        ...historyResp,
        appliedFilters: {
          view: 'waiting_client',
          waitingReason: 'all',
        },
      },
    ],
    [
      'Closed Commission with Valid proposal',
      {
        ...historyResp,
        items: [
          { ...closedItem, latestProposal: { ...waitingProposal.latestProposal, status: 'Valid' } },
        ],
      },
    ],
    [
      'Closed Commission with Accepted proposal',
      {
        ...historyResp,
        items: [
          { ...closedItem, latestProposal: { ...agreedItem.latestProposal, status: 'Accepted' } },
        ],
      },
    ],
    [
      'draft_ready item missing draft summary',
      {
        ...actionResp,
        items: [{ ...draftReadyItem, draft: null }],
      },
    ],
  ]

  for (const [label, payload] of rejectedInboxCases) {
    assertRejected('WorkspaceInboxResponse', payload, label)
  }
})

test('7. Conformance rules translate v2 Proposal decisions and enforce dynamic page.limit bounds', () => {
  const decisionMap = {
    decline: 'Decline',
    request_changes: 'RequestChanges',
  }
  const translateDecision = (upstream, proposalVersionId, version) => {
    const mapped = decisionMap[upstream.decision]
    assert.ok(mapped, `Unsupported v2 decision: ${upstream.decision}`)
    return {
      decision: mapped,
      declinedAt: upstream.declinedAt,
      proposalVersionId,
      version,
      ...(upstream.note !== undefined ? { note: upstream.note } : {}),
    }
  }

  const v2Decline = { decision: 'decline', declinedAt: '2026-12-20T09:30:00Z' }
  const v2RequestChanges = {
    decision: 'request_changes',
    declinedAt: '2026-12-20T09:30:00Z',
    note: 'Mohon sesuaikan jadwal pengiriman.',
  }
  const proposalVersionId = '60000000-0000-4000-8000-000000000099'

  const translatedDecline = translateDecision(v2Decline, proposalVersionId, 1)
  assertValid('ProposalDecisionSummary', translatedDecline, 'v2 decline translated to Decline')
  assert.deepStrictEqual(translatedDecline, {
    decision: 'Decline',
    declinedAt: v2Decline.declinedAt,
    proposalVersionId,
    version: 1,
  })

  const translatedRequestChanges = translateDecision(v2RequestChanges, proposalVersionId, 2)
  assertValid(
    'ProposalDecisionSummary',
    translatedRequestChanges,
    'v2 request_changes translated to RequestChanges',
  )
  assert.deepStrictEqual(translatedRequestChanges, {
    decision: 'RequestChanges',
    declinedAt: v2RequestChanges.declinedAt,
    note: v2RequestChanges.note,
    proposalVersionId,
    version: 2,
  })
  assertRejected(
    'ProposalDecisionSummary',
    { proposalVersionId, version: 1, ...v2Decline },
    'raw v2 snake_case decline',
  )
  assertRejected(
    'ProposalDecisionSummary',
    { proposalVersionId, version: 2, ...v2RequestChanges },
    'raw v2 snake_case request_changes',
  )

  const dashboardBase = conformance.validDashboardResponses.multiDesignerActiveAndHistory
  assert.doesNotThrow(() =>
    assertPageBound(
      {
        ...dashboardBase,
        items: dashboardBase.items.slice(0, 1),
        page: { ...dashboardBase.page, limit: 1 },
      },
      'dashboard 1 item limit 1',
    ),
  )
  assert.throws(() =>
    assertPageBound(
      {
        ...dashboardBase,
        items: dashboardBase.items.slice(0, 2),
        page: { ...dashboardBase.page, limit: 1 },
      },
      'dashboard 2 items limit 1',
    ),
  )

  const inboxBase = conformance.validInboxResponses.defaultActionRequired
  assert.doesNotThrow(() =>
    assertPageBound(
      { ...inboxBase, items: inboxBase.items.slice(0, 1), page: { ...inboxBase.page, limit: 1 } },
      'inbox 1 item limit 1',
    ),
  )
  assert.throws(() =>
    assertPageBound(
      { ...inboxBase, items: inboxBase.items.slice(0, 2), page: { ...inboxBase.page, limit: 1 } },
      'inbox 2 items limit 1',
    ),
  )
})
