import assert from 'node:assert/strict'
// oxlint-disable-next-line vitest/no-import-node-test -- Web helper unit tests run directly on Node.js.
import { describe, it } from 'node:test'

import {
  AGENT_RUN_STATUS_META,
  AGENT_RUN_STATUSES,
  COMMISSION_STATUS_META,
  COMMISSION_STATUSES,
  PROJECT_STATUS_META,
  PROJECT_STATUSES,
  PROPOSAL_STATUS_META,
  PROPOSAL_STATUSES,
} from './status.ts'

describe('canonical status registries', () => {
  it('covers every AgentRunStatus from contracts/http/v1/schemas/commissions.yaml', () => {
    assert.deepEqual(
      [...AGENT_RUN_STATUSES],
      ['Queued', 'Running', 'WaitingClarification', 'Completed', 'Failed'],
    )
    for (const status of AGENT_RUN_STATUSES) {
      assert.equal(AGENT_RUN_STATUS_META[status].family, 'agent')
      assert.ok(AGENT_RUN_STATUS_META[status].label.length > 0)
    }
  })

  it('covers every CommissionStatus from contracts/http/v1/schemas/common.yaml', () => {
    assert.deepEqual([...COMMISSION_STATUSES], ['Open', 'Agreed', 'Completed', 'Closed'])
    for (const status of COMMISSION_STATUSES) {
      assert.equal(COMMISSION_STATUS_META[status].family, 'commission')
      assert.ok(COMMISSION_STATUS_META[status].label.length > 0)
    }
  })

  it('covers every ProposalVersion status from contracts/http/v1/schemas/commissions.yaml', () => {
    assert.deepEqual(
      [...PROPOSAL_STATUSES],
      ['Valid', 'Accepted', 'Superseded', 'Declined', 'Expired'],
    )
    for (const status of PROPOSAL_STATUSES) {
      assert.equal(PROPOSAL_STATUS_META[status].family, 'proposal')
      assert.ok(PROPOSAL_STATUS_META[status].label.length > 0)
    }
  })

  it('covers every ProjectStatus from contracts/http/v1/schemas/common.yaml', () => {
    assert.deepEqual([...PROJECT_STATUSES], ['To Do', 'In Progress', 'In Review', 'Completed'])
    for (const status of PROJECT_STATUSES) {
      assert.equal(PROJECT_STATUS_META[status].family, 'project')
      assert.ok(PROJECT_STATUS_META[status].label.length > 0)
    }
  })
})
