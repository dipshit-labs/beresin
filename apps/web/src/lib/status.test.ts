import { describe, expect, it } from 'vitest'

import {
  AGENT_RUN_STATUS_META,
  AGENT_RUN_STATUSES,
  COMMISSION_STATUS_META,
  COMMISSION_STATUSES,
  PROJECT_STATUS_META,
  PROJECT_STATUSES,
  PROPOSAL_STATUS_META,
  PROPOSAL_STATUSES,
} from './status'

describe('canonical status registries', () => {
  it('covers every AgentRunStatus from contracts/http/v1/schemas/commissions.yaml', () => {
    expect([...AGENT_RUN_STATUSES]).toStrictEqual([
      'Queued',
      'Running',
      'WaitingClarification',
      'Completed',
      'Failed',
    ])
    for (const status of AGENT_RUN_STATUSES) {
      expect(AGENT_RUN_STATUS_META[status].family).toBe('agent')
      expect(AGENT_RUN_STATUS_META[status].label.length).toBeGreaterThan(0)
    }
  })

  it('covers every CommissionStatus from contracts/http/v1/schemas/common.yaml', () => {
    expect([...COMMISSION_STATUSES]).toStrictEqual(['Open', 'Agreed', 'Completed', 'Closed'])
    for (const status of COMMISSION_STATUSES) {
      expect(COMMISSION_STATUS_META[status].family).toBe('commission')
      expect(COMMISSION_STATUS_META[status].label.length).toBeGreaterThan(0)
    }
  })

  it('covers every ProposalVersion status from contracts/http/v1/schemas/commissions.yaml', () => {
    expect([...PROPOSAL_STATUSES]).toStrictEqual([
      'Valid',
      'Accepted',
      'Superseded',
      'Declined',
      'Expired',
    ])
    for (const status of PROPOSAL_STATUSES) {
      expect(PROPOSAL_STATUS_META[status].family).toBe('proposal')
      expect(PROPOSAL_STATUS_META[status].label.length).toBeGreaterThan(0)
    }
  })

  it('covers every ProjectStatus from contracts/http/v1/schemas/common.yaml', () => {
    expect([...PROJECT_STATUSES]).toStrictEqual(['To Do', 'In Progress', 'In Review', 'Completed'])
    for (const status of PROJECT_STATUSES) {
      expect(PROJECT_STATUS_META[status].family).toBe('project')
      expect(PROJECT_STATUS_META[status].label.length).toBeGreaterThan(0)
    }
  })
})
