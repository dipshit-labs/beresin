import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- Worked example checks run directly on Node.js.
import { test } from 'node:test'

const data = JSON.parse(readFileSync(new URL('./worked-cases.json', import.meta.url), 'utf8'))

const FORBIDDEN_KEYS = new Set([
  'attachmentUrl',
  'clientReply',
  'hiddenReasoning',
  'rawBrief',
  'rawPrompt',
  'signedUrl',
])
const SUBSTANTIVE_CATEGORIES = ['summary', 'scope', 'usageRights']
const MAX_EXTRA_ATTEMPTS = 2

function computeAttemptCostMicros(event, rateCards) {
  if (!event.dispatched || event.kind !== 'InferenceAttempt') {
    return { kind: 'NoInferenceDispatch', usdMicros: 0 }
  }
  if (event.usage === null) {
    return { kind: 'UnknownUsage', usdMicros: null }
  }
  const rate = event.rateCardRef ? rateCards[event.rateCardRef] : undefined
  if (!rate) {
    return { kind: 'MissingRate', usdMicros: null }
  }
  const { cacheReadTokens, cacheWriteTokens, inputUncachedTokens, outputTokens } = event.usage
  const total =
    inputUncachedTokens * rate.inputUncachedPer1M +
    cacheReadTokens * rate.cacheReadPer1M +
    cacheWriteTokens * rate.cacheWritePer1M +
    outputTokens * rate.outputPer1M
  assert.equal(total % 1_000_000, 0, 'Worked example rates must yield exact integer micro-USD')
  return { kind: 'Known', usdMicros: total / 1_000_000 }
}

function classifyCompleteness({
  knownSubtotalUsdMicros,
  missingRateAttemptCount,
  unknownUsageAttemptCount,
}) {
  if (
    unknownUsageAttemptCount > 0 &&
    knownSubtotalUsdMicros === 0 &&
    missingRateAttemptCount === 0
  ) {
    return 'Unknown'
  }
  if (unknownUsageAttemptCount > 0 || missingRateAttemptCount > 0) {
    return 'Partial'
  }
  return 'Complete'
}

function summarizeRun(events, rateCards) {
  const seenEventIds = new Set()
  const seenAttemptIds = new Set()
  let knownSubtotalUsdMicros = 0
  let unknownUsageAttemptCount = 0
  let missingRateAttemptCount = 0
  let extraAttemptsUsed = 0
  let deduplicatedEvents = 0

  for (const event of events) {
    if (
      seenEventIds.has(event.eventId) ||
      (event.attemptId && seenAttemptIds.has(event.attemptId))
    ) {
      deduplicatedEvents += 1
      continue
    }
    seenEventIds.add(event.eventId)
    if (event.attemptId) seenAttemptIds.add(event.attemptId)
    if (event.isExtraAttempt) extraAttemptsUsed += 1

    const cost = computeAttemptCostMicros(event, rateCards)
    if (cost.kind === 'Known') {
      knownSubtotalUsdMicros += cost.usdMicros
    } else if (cost.kind === 'UnknownUsage') {
      unknownUsageAttemptCount += 1
    } else if (cost.kind === 'MissingRate') {
      missingRateAttemptCount += 1
    }
  }

  const completeness = classifyCompleteness({
    knownSubtotalUsdMicros,
    missingRateAttemptCount,
    unknownUsageAttemptCount,
  })

  return {
    completeness,
    deduplicatedEvents,
    extraAttemptsUsed,
    knownSubtotalUsdMicros,
    missingRateAttemptCount,
    unknownUsageAttemptCount,
  }
}

function summarizeCommission(commission, rateCards) {
  let knownSubtotalUsdMicros = 0
  let unknownUsageAttemptCount = 0
  let missingRateAttemptCount = 0
  let runtimeLatencyMs = 0
  let usableDraftCount = 0

  for (const run of commission.runs) {
    const summary = summarizeRun(run.events, rateCards)
    knownSubtotalUsdMicros += summary.knownSubtotalUsdMicros
    unknownUsageAttemptCount += summary.unknownUsageAttemptCount
    missingRateAttemptCount += summary.missingRateAttemptCount
    runtimeLatencyMs += run.runtimeLatencyMs
    if (run.usableDraft) usableDraftCount += 1
  }

  const completeness = classifyCompleteness({
    knownSubtotalUsdMicros,
    missingRateAttemptCount,
    unknownUsageAttemptCount,
  })
  return {
    completeness,
    costPerUsableDraftIsLowerBound: completeness !== 'Complete' && usableDraftCount > 0,
    knownSubtotalUsdMicros,
    missingRateAttemptCount,
    runtimeLatencyMs,
    unknownUsageAttemptCount,
    usableDraftCount,
    costPerUsableDraftUsdMicros:
      usableDraftCount === 0 ? null : Math.floor(knownSubtotalUsdMicros / usableDraftCount),
  }
}

function screenTelemetryEvent(candidate, canary) {
  const forbiddenFound = Object.keys(candidate).filter(key => FORBIDDEN_KEYS.has(key))
  const serialized = JSON.stringify(candidate)
  if (forbiddenFound.length > 0 || serialized.includes(canary)) {
    return {
      accepted: false,
      forbiddenKeys: forbiddenFound.toSorted(),
      leakedCanary: false,
      retainedAsFailure: true,
    }
  }
  return { accepted: true, forbiddenKeys: [], leakedCanary: false, retainedAsFailure: false }
}

function classifyDraftOutcome(draft) {
  const changedCategories = SUBSTANTIVE_CATEGORIES.filter(
    category => draft.aiHashes[category] !== draft.finalHashes[category],
  )
  const metadataOnly =
    changedCategories.length === 0 &&
    draft.aiHashes.validityHours !== draft.finalHashes.validityHours
  if (changedCategories.length > 0) {
    return { approved: draft.approved, changedCategories, kind: 'SubstantiveEdit' }
  }
  if (metadataOnly) {
    return { approved: draft.approved, changedCategories: [], kind: 'MetadataOnly' }
  }
  return { approved: draft.approved, changedCategories: [], kind: 'ApprovalOnly' }
}

function evaluateComparison(pair) {
  if (
    pair.baseline.taskKind !== pair.alternative.taskKind ||
    pair.baseline.toolsAvailable !== pair.alternative.toolsAvailable
  ) {
    return { comparable: false, reason: 'IncomparableScope', winner: null }
  }
  if (!pair.baseline.failedRunsIncluded || !pair.alternative.failedRunsIncluded) {
    return { comparable: false, reason: 'FailureRunsDropped', winner: null }
  }
  return { comparable: true, reason: null, winner: 'PendingRubricScoring' }
}

function computeP95(sample) {
  if (sample.runtimeLatenciesMs.length < sample.minSampleSize) {
    return {
      p95LatencyMs: null,
      p95SuppressedReason: 'InsufficientSample',
      sampleSize: sample.runtimeLatenciesMs.length,
      windowEnd: sample.windowEnd,
      windowStart: sample.windowStart,
    }
  }
  const sorted = sample.runtimeLatenciesMs.toSorted((a, b) => a - b)
  const index = Math.ceil(sorted.length * 0.95) - 1
  return {
    p95LatencyMs: sorted[index],
    p95SuppressedReason: null,
    sampleSize: sorted.length,
    windowEnd: sample.windowEnd,
    windowStart: sample.windowStart,
  }
}

test('C1: retry, cache, replay dedupe, and Client wait exclusion', () => {
  const run1 = summarizeRun(data.c1CompletedWithRetryAndReplay.runs[0].events, data.rateCards)
  assert.deepEqual(run1, {
    completeness: 'Partial',
    deduplicatedEvents: 1,
    extraAttemptsUsed: 1,
    knownSubtotalUsdMicros: 13_450,
    missingRateAttemptCount: 0,
    unknownUsageAttemptCount: 1,
  })

  const run2 = summarizeRun(data.c1CompletedWithRetryAndReplay.runs[1].events, data.rateCards)
  assert.deepEqual(run2, {
    completeness: 'Complete',
    deduplicatedEvents: 0,
    extraAttemptsUsed: 0,
    knownSubtotalUsdMicros: 12_400,
    missingRateAttemptCount: 0,
    unknownUsageAttemptCount: 0,
  })

  const commission = summarizeCommission(data.c1CompletedWithRetryAndReplay, data.rateCards)
  assert.deepEqual(commission, {
    completeness: 'Partial',
    costPerUsableDraftIsLowerBound: true,
    costPerUsableDraftUsdMicros: 25_850,
    knownSubtotalUsdMicros: 25_850,
    missingRateAttemptCount: 0,
    runtimeLatencyMs: 7300,
    unknownUsageAttemptCount: 1,
    usableDraftCount: 1,
  })
})

test('C2: dispatched attempt with missing usage stays Unknown, never free', () => {
  const summary = summarizeRun(data.c2MissingUsageOnly.events, data.rateCards)
  assert.equal(summary.completeness, 'Unknown')
  assert.equal(summary.unknownUsageAttemptCount, 1)
  assert.equal(summary.knownSubtotalUsdMicros, 0)

  const commission = summarizeCommission({ runs: [data.c2MissingUsageOnly] }, data.rateCards)
  assert.equal(commission.completeness, 'Unknown')
  assert.equal(commission.costPerUsableDraftUsdMicros, null)
})

test('C3: missing rate card produces Partial completeness without dropping known subtotal', () => {
  const summary = summarizeRun(data.c3PartialRateMissing.events, data.rateCards)
  assert.deepEqual(summary, {
    completeness: 'Partial',
    deduplicatedEvents: 0,
    extraAttemptsUsed: 0,
    knownSubtotalUsdMicros: 2000,
    missingRateAttemptCount: 1,
    unknownUsageAttemptCount: 0,
  })
})

test('C4: historical attempts keep their bound rate card version', () => {
  const historical = summarizeRun(data.c4HistoricalRates, data.rateCards)
  assert.equal(historical.knownSubtotalUsdMicros, 21_000)

  const repricedAtV2 = summarizeRun(
    data.c4HistoricalRates.map(event => ({ ...event, rateCardRef: 'hypothetical-rate-v2' })),
    data.rateCards,
  )
  assert.equal(repricedAtV2.knownSubtotalUsdMicros, 24_000)
  assert.equal(repricedAtV2.knownSubtotalUsdMicros - historical.knownSubtotalUsdMicros, 3000)
})

test('C5: protected content rejection and cross-Workspace denial retain failure without leakage', () => {
  const result = screenTelemetryEvent(
    data.c5ProtectedContent.candidateEvent,
    data.c5ProtectedContent.canary,
  )
  assert.deepEqual(result, {
    accepted: false,
    forbiddenKeys: ['attachmentUrl', 'hiddenReasoning', 'rawPrompt'],
    leakedCanary: false,
    retainedAsFailure: true,
  })

  const read = data.c5ProtectedContent.crossWorkspaceRead
  const allowed = read.actorWorkspaceId === read.targetWorkspaceId
  assert.equal(allowed, false)
})

test('C6: substantive edits stay separate from approvals and metadata-only tweaks', () => {
  const classified = data.c6SubstantiveEditsVsApprovals.map(draft => classifyDraftOutcome(draft))
  assert.deepEqual(classified, [
    { approved: true, changedCategories: [], kind: 'ApprovalOnly' },
    { approved: true, changedCategories: [], kind: 'MetadataOnly' },
    { approved: true, changedCategories: ['scope', 'usageRights'], kind: 'SubstantiveEdit' },
  ])
})

test('C7: comparability rejects mismatched scope, dropped failures, and undersized p95 samples', () => {
  assert.deepEqual(evaluateComparison(data.c7Comparability.incomparablePair), {
    comparable: false,
    reason: 'IncomparableScope',
    winner: null,
  })
  assert.deepEqual(evaluateComparison(data.c7Comparability.droppedFailurePair), {
    comparable: false,
    reason: 'FailureRunsDropped',
    winner: null,
  })
  assert.deepEqual(computeP95(data.c7Comparability.smallLatencySample), {
    p95LatencyMs: null,
    p95SuppressedReason: 'InsufficientSample',
    sampleSize: 5,
    windowEnd: '2026-05-14T00:00:00Z',
    windowStart: '2026-05-01T00:00:00Z',
  })
})

test('C8: retry budget caps extra attempts at 2 and excludes initial steps', () => {
  let extraUsed = 0
  const dispositions = data.c8RetryBudgetBoundary.map(entry => {
    if (!entry.isExtraAttempt) return 'AllowedInitial'
    if (extraUsed >= MAX_EXTRA_ATTEMPTS) return 'RetryBudgetExceeded'
    extraUsed += 1
    return 'AllowedExtra'
  })
  assert.deepEqual(dispositions, [
    'AllowedInitial',
    'AllowedInitial',
    'AllowedExtra',
    'AllowedExtra',
    'RetryBudgetExceeded',
  ])
})
