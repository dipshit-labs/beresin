import type { CalendarException, WorkingPeriod } from '../calculators/working-hours.ts'
import type { CommandType, EventType } from '../contracts/messages.ts'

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
  intake_open: boolean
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
  slug: string
  title: string
  description: string
  intake_open: boolean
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
  key: string
  label: string
  price: string | number
  position: number
}

export interface ServiceBriefQuestionsTable {
  id: string
  service_id: string
  key: string
  prompt: string
  question_type: 'short_text' | 'long_text' | 'single_choice'
  required: boolean
  options: string[] | null
  position: number
}

export interface CommissionsTable {
  id: string
  workspace_id: string
  service_id: string
  service_title_snapshot: string
  status: 'Open' | 'Agreed' | 'Completed' | 'Closed'
  closed_at: Date | null
  created_at: Date
  updated_at: Date
}

export interface ClarificationsTable {
  id: string
  commission_id: string
  run_id: string
  status: 'Pending' | 'Answered' | 'Bypassed'
  questions: ClarificationQuestionRow[]
  answers: ClarificationAnswerRow[] | null
  reply_revision: number
  asked_at: Date
  answered_at: Date | null
  bypassed_at: Date | null
}

export interface ProjectsTable {
  id: string
  commission_id: string
  workspace_id: string
  agreement_id: string
  status: 'To Do' | 'In Progress' | 'In Review' | 'Completed'
  start_date: string | null
  delivery_date: string | null
}

export interface HoldsTable {
  id: string
  commission_id: string
  workspace_id: string
  proposal_version_id: string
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

export interface AgentCommandsTable {
  id: string
  command_type: CommandType
  schema_version: number
  run_id: string
  commission_id: string
  workspace_id: string
  payload: Record<string, unknown>
  status: 'Pending' | 'Claimed' | 'Completed' | 'DeadLettered'
  attempts: number
  max_attempts: number
  available_at: Date
  claimed_by: string | null
  lease_expires_at: Date | null
  last_error: string | null
  created_at: Date
  updated_at: Date
  completed_at: Date | null
}

export interface AgentEventsTable {
  id: string
  event_type: EventType
  schema_version: number
  command_id: string
  run_id: string
  commission_id: string
  workspace_id: string
  payload: Record<string, unknown>
  occurred_at: Date
}

export interface WorkflowCheckpointsTable {
  run_id: string
  commission_id: string
  workspace_id: string
  status: string
  state: Record<string, unknown>
  updated_at: Date
}

export interface ProcessedCommandsTable {
  command_id: string
  command_type: CommandType
  run_id: string
  processed_at: Date
}

/**
 * Typed Kysely schema strictly scoped to tables and views granted to beresin_agent.
 */
export interface AgentDatabase {
  workspaces: WorkspacesTable
  services: ServicesTable
  service_add_ons: ServiceAddOnsTable
  service_brief_questions: ServiceBriefQuestionsTable
  commissions: CommissionsTable
  clarifications: ClarificationsTable
  projects: ProjectsTable
  holds: HoldsTable
  agent_runs: AgentRunsTable
  agent_briefs: AgentBriefsView
  agent_brief_attachments: AgentBriefAttachmentsView
  agent_commands: AgentCommandsTable
  agent_events: AgentEventsTable
  'agent_workflow.workflow_checkpoints': WorkflowCheckpointsTable
  'agent_workflow.processed_commands': ProcessedCommandsTable
}
