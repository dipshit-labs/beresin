import type { ReactNode } from 'react'

import type { AgentRunStatus, CommissionStatus, ProjectStatus, ProposalStatus } from '@/lib/status'

import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  HelpCircle,
  Layers,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react'

import { cn } from '@/lib/cn'
import {
  AGENT_RUN_STATUS_META,
  COMMISSION_STATUS_META,
  PROJECT_STATUS_META,
  PROPOSAL_STATUS_META,
} from '@/lib/status'

export type StatusBadgeSize = 'sm' | 'md'

interface SharedStatusBadgeProps {
  className?: string
  showCategory?: boolean
  size?: StatusBadgeSize
}

const SIZE_STYLES: Record<StatusBadgeSize, string> = {
  md: 'gap-1.5 px-2.5 py-1 text-xs',
  sm: 'gap-1 px-2 py-0.5 text-[11px]',
}

/* -------------------------------------------------------------------------- */
/* 1. Agent Execution Status (dashed technical pill + mono prefix)            */
/* -------------------------------------------------------------------------- */

const AGENT_STATUS_STYLES: Record<AgentRunStatus, string> = {
  Failed: 'border-status-agent-failed-border bg-status-agent-failed-bg text-status-agent-failed-fg',
  Queued: 'border-status-agent-queued-border bg-status-agent-queued-bg text-status-agent-queued-fg',
  Completed:
    'border-status-agent-completed-border bg-status-agent-completed-bg text-status-agent-completed-fg',
  Running:
    'border-status-agent-running-border bg-status-agent-running-bg text-status-agent-running-fg',
  WaitingClarification:
    'border-status-agent-waiting-border bg-status-agent-waiting-bg text-status-agent-waiting-fg',
}

function AgentStatusIcon({ status }: { status: AgentRunStatus }): ReactNode {
  switch (status) {
    case 'Queued':
      return <Clock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
    case 'Running':
      return (
        <Loader2 aria-hidden="true" className="size-3.5 shrink-0 animate-spin" strokeWidth={1.75} />
      )
    case 'WaitingClarification':
      return <HelpCircle aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
    case 'Completed':
      return <Sparkles aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
    case 'Failed':
      return <AlertCircle aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
  }
}

export interface AgentStatusBadgeProps extends SharedStatusBadgeProps {
  invalidated?: boolean
  status: AgentRunStatus
}

export function AgentStatusBadge({
  className,
  invalidated = false,
  showCategory = true,
  size = 'md',
  status,
}: AgentStatusBadgeProps) {
  const meta = AGENT_RUN_STATUS_META[status]

  return (
    <span
      data-status-family="agent"
      data-status-value={status}
      title={meta.description}
      className={cn(
        'inline-flex items-center rounded-full border border-dashed leading-none font-medium tracking-tight whitespace-nowrap',
        SIZE_STYLES[size],
        AGENT_STATUS_STYLES[status],
        invalidated && 'opacity-65',
        className,
      )}
    >
      <AgentStatusIcon status={status} />
      <span className="sr-only">
        {showCategory ? 'Status ' : `Status ${meta.familyLabel.toLowerCase()}: `}
      </span>
      {showCategory ? (
        <span className="font-mono text-[10px] font-semibold tracking-[0.05em] uppercase opacity-75">
          {meta.familyLabel}
        </span>
      ) : null}
      <span className={cn(invalidated && 'line-through')}>{meta.label}</span>
      {invalidated ? <span className="sr-only"> (tidak lagi berlaku)</span> : null}
    </span>
  )
}

/* -------------------------------------------------------------------------- */
/* 2. Commission Lifecycle Status (soft structured badge + geometric dot)     */
/* -------------------------------------------------------------------------- */

const COMMISSION_STATUS_STYLES: Record<CommissionStatus, string> = {
  Open: 'border-status-commission-open-border bg-status-commission-open-bg text-status-commission-open-fg',
  Agreed:
    'border-status-commission-agreed-border bg-status-commission-agreed-bg text-status-commission-agreed-fg',
  Closed:
    'border-status-commission-closed-border bg-status-commission-closed-bg text-status-commission-closed-fg',
  Completed:
    'border-status-commission-completed-border bg-status-commission-completed-bg text-status-commission-completed-fg',
}

function CommissionIndicator({ status }: { status: CommissionStatus }) {
  if (status === 'Open') {
    return (
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full border-2 border-current" />
    )
  }
  if (status === 'Closed') {
    return <span aria-hidden="true" className="h-0.5 w-2 shrink-0 rounded-full bg-current" />
  }
  return <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-current" />
}

export interface CommissionStatusBadgeProps extends SharedStatusBadgeProps {
  status: CommissionStatus
}

export function CommissionStatusBadge({
  className,
  showCategory = true,
  size = 'md',
  status,
}: CommissionStatusBadgeProps) {
  const meta = COMMISSION_STATUS_META[status]

  return (
    <span
      data-status-family="commission"
      data-status-value={status}
      title={meta.description}
      className={cn(
        'inline-flex items-center rounded-md border leading-none font-medium whitespace-nowrap',
        SIZE_STYLES[size],
        COMMISSION_STATUS_STYLES[status],
        className,
      )}
    >
      <CommissionIndicator status={status} />
      <span className="sr-only">
        {showCategory ? 'Status ' : `Status ${meta.familyLabel.toLowerCase()}: `}
      </span>
      {showCategory ? <span className="opacity-70">{meta.familyLabel}:</span> : null}
      <span>{meta.label}</span>
    </span>
  )
}

/* -------------------------------------------------------------------------- */
/* 3. Proposal Version Status (crisp bordered document tag + offer icon)      */
/* -------------------------------------------------------------------------- */

const PROPOSAL_STATUS_STYLES: Record<ProposalStatus, string> = {
  Accepted:
    'border-status-proposal-accepted-border bg-status-proposal-accepted-bg text-status-proposal-accepted-fg',
  Declined:
    'border-status-proposal-declined-border bg-status-proposal-declined-bg text-status-proposal-declined-fg',
  Expired:
    'border-status-proposal-expired-border bg-status-proposal-expired-bg text-status-proposal-expired-fg',
  Superseded:
    'border-status-proposal-superseded-border bg-status-proposal-superseded-bg text-status-proposal-superseded-fg',
  Valid:
    'border-status-proposal-valid-border bg-status-proposal-valid-bg text-status-proposal-valid-fg',
}

function ProposalStatusIcon({ status }: { status: ProposalStatus }): ReactNode {
  switch (status) {
    case 'Valid':
      return <FileText aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
    case 'Accepted':
      return <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
    case 'Superseded':
      return <Layers aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
    case 'Declined':
      return <X aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
    case 'Expired':
      return <Clock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
  }
}

export interface ProposalStatusBadgeProps extends SharedStatusBadgeProps {
  status: ProposalStatus
  version?: number
}

export function ProposalStatusBadge({
  className,
  showCategory = true,
  size = 'md',
  status,
  version,
}: ProposalStatusBadgeProps) {
  const meta = PROPOSAL_STATUS_META[status]
  const versionSuffix = typeof version === 'number' ? ` v${version}` : ''

  return (
    <span
      data-status-family="proposal"
      data-status-value={status}
      title={meta.description}
      className={cn(
        'inline-flex items-center rounded-md border-[1.5px] leading-none font-semibold whitespace-nowrap',
        SIZE_STYLES[size],
        PROPOSAL_STATUS_STYLES[status],
        className,
      )}
    >
      <ProposalStatusIcon status={status} />
      <span className="sr-only">
        {showCategory ? 'Status ' : `Status ${meta.familyLabel.toLowerCase()}: `}
      </span>
      {showCategory ? (
        <span className="font-normal opacity-80">
          {meta.familyLabel}
          {versionSuffix}
        </span>
      ) : versionSuffix ? (
        <span className="font-mono text-[10px] opacity-80">v{version}</span>
      ) : null}
      <span>{meta.label}</span>
    </span>
  )
}

/* -------------------------------------------------------------------------- */
/* 4. Project Board Status (progress ring indicator + board pill)             */
/* -------------------------------------------------------------------------- */

const PROJECT_STATUS_STYLES: Record<ProjectStatus, string> = {
  Completed:
    'border-status-project-completed-border bg-status-project-completed-bg text-status-project-completed-fg',
  'In Progress':
    'border-status-project-in-progress-border bg-status-project-in-progress-bg text-status-project-in-progress-fg',
  'In Review':
    'border-status-project-in-review-border bg-status-project-in-review-bg text-status-project-in-review-fg',
  'To Do':
    'border-status-project-todo-border bg-status-project-todo-bg text-status-project-todo-fg',
}

function ProjectProgressIcon({ status }: { status: ProjectStatus }) {
  if (status === 'Completed') {
    return <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
  }

  const dashOffset = status === 'To Do' ? 44 : status === 'In Progress' ? 22 : 11

  return (
    <svg aria-hidden="true" className="size-3.5 shrink-0" fill="none" viewBox="0 0 18 18">
      <circle cx="9" cy="9" r="7" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.2" />
      <circle
        cx="9"
        cy="9"
        r="7"
        stroke="currentColor"
        strokeDasharray="44"
        strokeDashoffset={dashOffset}
        strokeLinecap="round"
        strokeWidth="2.2"
        transform="rotate(-90 9 9)"
      />
    </svg>
  )
}

export interface ProjectStatusBadgeProps extends SharedStatusBadgeProps {
  status: ProjectStatus
}

export function ProjectStatusBadge({
  className,
  showCategory = false,
  size = 'md',
  status,
}: ProjectStatusBadgeProps) {
  const meta = PROJECT_STATUS_META[status]

  return (
    <span
      data-status-family="project"
      data-status-value={status}
      title={meta.description}
      className={cn(
        'inline-flex items-center rounded-lg border leading-none font-medium whitespace-nowrap',
        SIZE_STYLES[size],
        PROJECT_STATUS_STYLES[status],
        className,
      )}
    >
      <ProjectProgressIcon status={status} />
      <span className="sr-only">
        {showCategory ? 'Status ' : `Status ${meta.familyLabel.toLowerCase()}: `}
      </span>
      {showCategory ? <span className="opacity-70">{meta.familyLabel}:</span> : null}
      <span>{meta.label}</span>
    </span>
  )
}
