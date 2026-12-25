import type { CalendarException, WorkingPeriod } from '../calculators/working-hours.ts'

export interface BriefAnswerRow {
  questionKey: string
  prompt: string
  type: 'short_text' | 'long_text' | 'single_choice'
  value: string
}

export interface ClarificationQuestionRow {
  questionId: string
  topic: string
  question: string
}

export interface ClarificationAnswerRow {
  questionId: string
  answer: string
}

export interface WorkspacesTable {
  id: string
  currency: string
  time_zone: string
  working_hours: WorkingPeriod[]
  calendar_exceptions: CalendarException[]
  capacity_soft_limit: number | null
  default_policy_included_revisions: number
  default_policy_extra_revision_price: string | number | null
  default_policy_terms: string
}

export interface ServicesTable {
  id: string
  workspace_id: string
  base_price: string | number
  estimated_turnaround_days: number
  commercial_usage_fee_type: 'fixed' | 'percentage'
  commercial_usage_fee_amount: string | number | null
  commercial_usage_fee_basis_points: number | null
  rush_fee_type: 'fixed' | 'percentage' | null
  rush_fee_amount: string | number | null
  rush_fee_basis_points: number | null
  policy_source: 'workspaceDefault' | 'serviceSpecific'
  policy_included_revisions: number | null
  policy_extra_revision_price: string | number | null
  policy_terms: string | null
  default_milestone_labels: string[]
}

export interface ServiceAddOnsTable {
  id: string
  service_id: string
  label: string
  price: string | number
  position: number
}

export interface CommissionsTable {
  id: string
  workspace_id: string
  service_id: string
  service_title_snapshot: string
}

export interface ClarificationsTable {
  id: string
  commission_id: string
  run_id: string
  status: 'Pending' | 'Answered' | 'Bypassed'
  questions: ClarificationQuestionRow[]
  answers: ClarificationAnswerRow[] | null
  reply_revision: number
  answered_at: Date | null
}

export interface ProjectsTable {
  commission_id: string
  workspace_id: string
  status: 'To Do' | 'In Progress' | 'In Review' | 'Completed'
  start_date: string | null
  delivery_date: string | null
}

export interface HoldsTable {
  commission_id: string
  workspace_id: string
  status: 'Active' | 'Locked' | 'Released'
  start_date: string
  delivery_date: string
  expires_at: Date
}

export interface AgentRunsTable {
  id: string
  commission_id: string
  workspace_id: string
  brief_version: number
  clarification_id: string | null
  reply_revision: number | null
  status: 'Queued' | 'Running' | 'WaitingClarification' | 'Completed' | 'Failed'
  invalidated: boolean
}

export interface AgentBriefsView {
  id: string
  commission_id: string
  workspace_id: string
  version: number
  client_name: string
  description: string
  preferred_deadline: string | null
  budget_amount: string | number | null
  budget_currency: string | null
  answers: BriefAnswerRow[]
  submitted_at: Date
}

export interface AgentBriefAttachmentsView {
  brief_id: string
  commission_id: string
  workspace_id: string
  file_id: string
  file_name: string
  content_type: string
  size_bytes: number
  position: number
}

/**
 * The tables, views and columns used by the scoped read repository.
 */
export interface AgentDatabase {
  workspaces: WorkspacesTable
  services: ServicesTable
  service_add_ons: ServiceAddOnsTable
  commissions: CommissionsTable
  clarifications: ClarificationsTable
  projects: ProjectsTable
  holds: HoldsTable
  agent_runs: AgentRunsTable
  agent_briefs: AgentBriefsView
  agent_brief_attachments: AgentBriefAttachmentsView
}
