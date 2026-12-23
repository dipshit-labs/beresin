-- +goose Up

-- Separate schema owned by the Commission Agent worker for checkpoints and command deduplication (ADR 0004, ADR 0005).
CREATE SCHEMA IF NOT EXISTS agent_workflow;

-- =============================================================================
-- Identity and Access
-- =============================================================================

CREATE TABLE designers (
    id UUID PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    is_demo_locked BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE designer_sessions (
    id UUID PRIMARY KEY,
    designer_id UUID NOT NULL REFERENCES designers (id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ
);

CREATE INDEX designer_sessions_designer_id_idx ON designer_sessions (designer_id);

-- =============================================================================
-- Workspace and Catalog
-- =============================================================================

CREATE TABLE workspaces (
    id UUID PRIMARY KEY,
    designer_id UUID NOT NULL UNIQUE REFERENCES designers (id) ON DELETE RESTRICT,
    designer_slug TEXT NOT NULL UNIQUE CHECK (
        designer_slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(designer_slug) <= 80
    ),
    is_demo BOOLEAN NOT NULL DEFAULT FALSE,
    currency CHAR(3) NOT NULL DEFAULT 'IDR' CHECK (currency ~ '^[A-Z]{3}$'),
    intake_open BOOLEAN NOT NULL DEFAULT TRUE,
    time_zone TEXT NOT NULL DEFAULT 'Asia/Jakarta' CHECK (char_length(time_zone) > 0),
    working_hours JSONB NOT NULL CHECK (jsonb_typeof(working_hours) = 'array' AND jsonb_array_length(working_hours) >= 1),
    calendar_exceptions JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(calendar_exceptions) = 'array'),
    capacity_soft_limit INTEGER DEFAULT 2 CHECK (capacity_soft_limit IS NULL OR capacity_soft_limit >= 1),
    default_policy_included_revisions INTEGER NOT NULL DEFAULT 2 CHECK (default_policy_included_revisions >= 0),
    default_policy_extra_revision_price BIGINT CHECK (
        default_policy_extra_revision_price IS NULL OR default_policy_extra_revision_price >= 0
    ),
    default_policy_terms TEXT NOT NULL DEFAULT '',
    demo_last_reset_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX workspaces_single_demo_idx ON workspaces (is_demo) WHERE is_demo = TRUE;

CREATE TABLE demo_reset_locks (
    workspace_id UUID PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
    locked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_by TEXT NOT NULL
);

CREATE TABLE services (
    id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    slug TEXT NOT NULL CHECK (
        slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(slug) <= 80
    ),
    title TEXT NOT NULL CHECK (char_length(title) > 0),
    description TEXT NOT NULL CHECK (char_length(description) > 0),
    intake_open BOOLEAN NOT NULL DEFAULT TRUE,
    base_price BIGINT NOT NULL CHECK (base_price >= 0),
    estimated_turnaround_days INTEGER NOT NULL CHECK (estimated_turnaround_days >= 1),
    commercial_usage_fee_type TEXT NOT NULL CHECK (commercial_usage_fee_type IN ('fixed', 'percentage')),
    commercial_usage_fee_amount BIGINT CHECK (
        commercial_usage_fee_amount IS NULL OR commercial_usage_fee_amount >= 0
    ),
    commercial_usage_fee_basis_points INTEGER CHECK (
        commercial_usage_fee_basis_points IS NULL OR commercial_usage_fee_basis_points >= 0
    ),
    rush_fee_type TEXT CHECK (rush_fee_type IS NULL OR rush_fee_type IN ('fixed', 'percentage')),
    rush_fee_amount BIGINT CHECK (rush_fee_amount IS NULL OR rush_fee_amount >= 0),
    rush_fee_basis_points INTEGER CHECK (rush_fee_basis_points IS NULL OR rush_fee_basis_points >= 0),
    policy_source TEXT NOT NULL CHECK (policy_source IN ('workspaceDefault', 'serviceSpecific')),
    policy_included_revisions INTEGER CHECK (
        policy_included_revisions IS NULL OR policy_included_revisions >= 0
    ),
    policy_extra_revision_price BIGINT CHECK (
        policy_extra_revision_price IS NULL OR policy_extra_revision_price >= 0
    ),
    policy_terms TEXT,
    default_milestone_labels JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(default_milestone_labels) = 'array'),
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, slug),
    CHECK (
        (commercial_usage_fee_type = 'fixed' AND commercial_usage_fee_amount IS NOT NULL AND commercial_usage_fee_basis_points IS NULL)
        OR (commercial_usage_fee_type = 'percentage' AND commercial_usage_fee_basis_points IS NOT NULL AND commercial_usage_fee_amount IS NULL)
    ),
    CHECK ((
        (rush_fee_type IS NULL AND rush_fee_amount IS NULL AND rush_fee_basis_points IS NULL)
        OR (rush_fee_type = 'fixed' AND rush_fee_amount IS NOT NULL AND rush_fee_basis_points IS NULL)
        OR (rush_fee_type = 'percentage' AND rush_fee_basis_points IS NOT NULL AND rush_fee_amount IS NULL)
    ) IS TRUE),
    CHECK (
        (policy_source = 'workspaceDefault' AND policy_included_revisions IS NULL AND policy_extra_revision_price IS NULL AND policy_terms IS NULL)
        OR (policy_source = 'serviceSpecific' AND policy_included_revisions IS NOT NULL AND policy_terms IS NOT NULL)
    )
);

CREATE INDEX services_workspace_id_idx ON services (workspace_id);

CREATE TABLE service_add_ons (
    id UUID PRIMARY KEY,
    service_id UUID NOT NULL REFERENCES services (id) ON DELETE CASCADE,
    key TEXT NOT NULL CHECK (key ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(key) <= 80),
    label TEXT NOT NULL CHECK (char_length(label) > 0),
    price BIGINT NOT NULL CHECK (price >= 0),
    position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
    UNIQUE (service_id, key)
);

CREATE TABLE service_brief_questions (
    id UUID PRIMARY KEY,
    service_id UUID NOT NULL REFERENCES services (id) ON DELETE CASCADE,
    key TEXT NOT NULL CHECK (key ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(key) <= 80),
    prompt TEXT NOT NULL CHECK (char_length(prompt) > 0),
    question_type TEXT NOT NULL CHECK (question_type IN ('short_text', 'long_text', 'single_choice')),
    required BOOLEAN NOT NULL DEFAULT FALSE,
    options JSONB,
    position INTEGER NOT NULL CHECK (position >= 0 AND position < 3),
    UNIQUE (service_id, key),
    UNIQUE (service_id, position),
    CHECK (
        (question_type = 'single_choice' AND options IS NOT NULL AND jsonb_typeof(options) = 'array' AND jsonb_array_length(options) >= 2)
        OR (question_type IN ('short_text', 'long_text') AND options IS NULL)
    )
);

-- =============================================================================
-- File Metadata (Cloudflare R2 S3-compatible objects)
-- =============================================================================

CREATE TABLE file_uploads (
    id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    scope TEXT NOT NULL CHECK (scope IN ('service_sample', 'brief_attachment', 'project_file')),
    service_id UUID REFERENCES services (id) ON DELETE CASCADE,
    project_id UUID,
    is_public BOOLEAN NOT NULL DEFAULT FALSE,
    file_name TEXT NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 255),
    content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 1 AND size_bytes <= 10000000),
    storage_key TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Completed', 'Claimed')),
    claim_token_hash TEXT,
    claim_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    claimed_at TIMESTAMPTZ,
    CHECK (
        scope <> 'service_sample'
        OR content_type IN ('image/png', 'image/jpeg', 'image/webp')
    ),
    CHECK (scope = 'service_sample' OR is_public = FALSE)
);

CREATE INDEX file_uploads_workspace_id_idx ON file_uploads (workspace_id);

CREATE TABLE service_samples (
    service_id UUID NOT NULL REFERENCES services (id) ON DELETE CASCADE,
    file_id UUID NOT NULL UNIQUE REFERENCES file_uploads (id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    PRIMARY KEY (service_id, file_id),
    UNIQUE (service_id, position)
);

-- =============================================================================
-- Commission Intake, Briefs, Guest Access, and Agent Runs
-- =============================================================================

-- Commission lifecycle is explicitly separated from agent run status and Project status.
CREATE TABLE commissions (
    id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    service_id UUID NOT NULL REFERENCES services (id) ON DELETE RESTRICT,
    service_title_snapshot TEXT NOT NULL CHECK (char_length(service_title_snapshot) > 0),
    status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Agreed', 'Completed', 'Closed')),
    closed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX commissions_workspace_status_idx ON commissions (workspace_id, status);

CREATE TABLE guest_verification_tokens (
    id UUID PRIMARY KEY,
    commission_id UUID NOT NULL REFERENCES commissions (id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX guest_verification_tokens_commission_id_idx ON guest_verification_tokens (commission_id);

CREATE TABLE guest_sessions (
    id UUID PRIMARY KEY,
    commission_id UUID NOT NULL REFERENCES commissions (id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ
);

CREATE INDEX guest_sessions_commission_id_idx ON guest_sessions (commission_id);

CREATE TABLE briefs (
    id UUID PRIMARY KEY,
    commission_id UUID NOT NULL UNIQUE REFERENCES commissions (id) ON DELETE CASCADE,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    client_name TEXT NOT NULL CHECK (char_length(client_name) > 0),
    client_email TEXT NOT NULL CHECK (char_length(client_email) > 0),
    description TEXT NOT NULL CHECK (char_length(description) > 0),
    preferred_deadline DATE,
    budget_amount BIGINT CHECK (budget_amount IS NULL OR budget_amount >= 0),
    budget_currency CHAR(3) CHECK (budget_currency IS NULL OR budget_currency ~ '^[A-Z]{3}$'),
    answers JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(answers) = 'array' AND jsonb_array_length(answers) <= 3),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((budget_amount IS NULL) = (budget_currency IS NULL))
);

CREATE TABLE brief_attachments (
    brief_id UUID NOT NULL REFERENCES briefs (id) ON DELETE CASCADE,
    file_id UUID NOT NULL UNIQUE REFERENCES file_uploads (id) ON DELETE RESTRICT,
    position INTEGER NOT NULL CHECK (position >= 0 AND position < 5),
    PRIMARY KEY (brief_id, file_id),
    UNIQUE (brief_id, position)
);

-- Agent run status is explicitly separated from Commission lifecycle and Project status.
CREATE TABLE agent_runs (
    id UUID PRIMARY KEY,
    commission_id UUID NOT NULL REFERENCES commissions (id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    brief_version INTEGER NOT NULL CHECK (brief_version >= 1),
    clarification_id UUID,
    reply_revision INTEGER CHECK (reply_revision IS NULL OR reply_revision >= 1),
    status TEXT NOT NULL DEFAULT 'Queued' CHECK (
        status IN ('Queued', 'Running', 'WaitingClarification', 'Completed', 'Failed')
    ),
    invalidated BOOLEAN NOT NULL DEFAULT FALSE,
    candidate_recommendation JSONB,
    failure_code TEXT,
    failure_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((clarification_id IS NULL) = (reply_revision IS NULL))
);

CREATE INDEX agent_runs_commission_created_idx ON agent_runs (commission_id, created_at DESC);

CREATE TABLE agent_tool_calls (
    id UUID PRIMARY KEY,
    run_id UUID NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
    sequence INTEGER NOT NULL CHECK (sequence >= 1),
    tool_name TEXT NOT NULL CHECK (
        tool_name IN (
            'ReadBrief',
            'ReadClarificationReply',
            'ReadServicePolicy',
            'ReadStructuredPricing',
            'ReadWorkingHours',
            'ReadWorkload',
            'CalculateQuote',
            'CheckCapacity'
        )
    ),
    status TEXT NOT NULL CHECK (status IN ('Succeeded', 'Failed')),
    duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
    input_summary JSONB NOT NULL,
    output_summary JSONB NOT NULL,
    warning_codes JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warning_codes) = 'array'),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (run_id, sequence)
);

-- At most one Clarification round per Commission.
CREATE TABLE clarifications (
    id UUID PRIMARY KEY,
    commission_id UUID NOT NULL UNIQUE REFERENCES commissions (id) ON DELETE CASCADE,
    run_id UUID NOT NULL REFERENCES agent_runs (id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Answered', 'Bypassed')),
    questions JSONB NOT NULL CHECK (jsonb_typeof(questions) = 'array' AND jsonb_array_length(questions) >= 1),
    answers JSONB CHECK (answers IS NULL OR (jsonb_typeof(answers) = 'array' AND jsonb_array_length(answers) >= 1)),
    reply_revision INTEGER NOT NULL DEFAULT 0 CHECK (reply_revision >= 0),
    asked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    answered_at TIMESTAMPTZ,
    bypassed_at TIMESTAMPTZ,
    CHECK (
        (status = 'Pending' AND answers IS NULL AND answered_at IS NULL AND bypassed_at IS NULL)
        OR (status = 'Answered' AND answers IS NOT NULL AND answered_at IS NOT NULL AND reply_revision >= 1 AND bypassed_at IS NULL)
        OR (status = 'Bypassed' AND bypassed_at IS NOT NULL AND answers IS NULL AND answered_at IS NULL)
    )
);

-- =============================================================================
-- Offers: Private Drafts, Proposal Versions, Holds, Agreements
-- =============================================================================

CREATE TABLE drafts (
    commission_id UUID PRIMARY KEY REFERENCES commissions (id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    terms JSONB NOT NULL,
    validity_hours INTEGER NOT NULL DEFAULT 72 CHECK (validity_hours >= 1),
    ai_snapshot JSONB,
    ai_snapshot_run_id UUID REFERENCES agent_runs (id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((ai_snapshot IS NULL) = (ai_snapshot_run_id IS NULL))
);

CREATE TABLE proposal_versions (
    id UUID PRIMARY KEY,
    commission_id UUID NOT NULL REFERENCES commissions (id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version >= 1),
    status TEXT NOT NULL DEFAULT 'Valid' CHECK (
        status IN ('Valid', 'Accepted', 'Superseded', 'Declined', 'Expired')
    ),
    terms JSONB NOT NULL,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    decline_decision TEXT CHECK (decline_decision IS NULL OR decline_decision IN ('Decline', 'RequestChanges')),
    decline_note TEXT,
    declined_at TIMESTAMPTZ,
    UNIQUE (commission_id, version),
    CHECK (expires_at > sent_at),
    CHECK (
        (status <> 'Declined' AND decline_decision IS NULL AND decline_note IS NULL AND declined_at IS NULL)
        OR (
            status = 'Declined'
            AND decline_decision IS NOT NULL
            AND declined_at IS NOT NULL
            AND (decline_decision <> 'RequestChanges' OR (decline_note IS NOT NULL AND char_length(decline_note) > 0))
        )
    )
);

CREATE UNIQUE INDEX proposal_versions_one_valid_per_commission_idx
    ON proposal_versions (commission_id)
    WHERE status = 'Valid';

CREATE UNIQUE INDEX proposal_versions_one_accepted_per_commission_idx
    ON proposal_versions (commission_id)
    WHERE status = 'Accepted';

-- At most one Hold per Commission.
CREATE TABLE holds (
    id UUID PRIMARY KEY,
    commission_id UUID NOT NULL UNIQUE REFERENCES commissions (id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    proposal_version_id UUID NOT NULL REFERENCES proposal_versions (id) ON DELETE RESTRICT,
    status TEXT NOT NULL CHECK (status IN ('Active', 'Locked', 'Released')),
    start_date DATE NOT NULL,
    delivery_date DATE NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (delivery_date >= start_date)
);

CREATE INDEX holds_workspace_active_window_idx
    ON holds (workspace_id, start_date, delivery_date)
    WHERE status = 'Active';

CREATE TABLE agreements (
    id UUID PRIMARY KEY,
    commission_id UUID NOT NULL UNIQUE REFERENCES commissions (id) ON DELETE CASCADE,
    proposal_version_id UUID NOT NULL UNIQUE REFERENCES proposal_versions (id) ON DELETE RESTRICT,
    terms JSONB NOT NULL,
    accepted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- Projects, Milestones, Work Versions, Reviews, Change Offers, Final Delivery
-- =============================================================================

-- Project status is explicitly separated from Commission lifecycle and agent run status.
CREATE TABLE projects (
    id UUID PRIMARY KEY,
    commission_id UUID NOT NULL UNIQUE REFERENCES commissions (id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    agreement_id UUID NOT NULL UNIQUE REFERENCES agreements (id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'To Do' CHECK (
        status IN ('To Do', 'In Progress', 'In Review', 'Completed')
    ),
    current_terms JSONB NOT NULL,
    start_date DATE,
    delivery_date DATE,
    used_revisions INTEGER NOT NULL DEFAULT 0 CHECK (used_revisions >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (start_date IS NULL OR (delivery_date IS NOT NULL AND delivery_date >= start_date))
);

CREATE INDEX projects_workspace_active_window_idx
    ON projects (workspace_id, start_date, delivery_date)
    WHERE status <> 'Completed';

ALTER TABLE file_uploads
    ADD CONSTRAINT file_uploads_project_id_fkey
    FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE;

CREATE TABLE milestones (
    id UUID PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    label TEXT NOT NULL CHECK (char_length(label) > 0),
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'In Progress', 'Done')),
    position INTEGER NOT NULL CHECK (position >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, position)
);

CREATE TABLE work_versions (
    id UUID PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL CHECK (version_number >= 1),
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, version_number)
);

CREATE TABLE work_version_files (
    work_version_id UUID NOT NULL REFERENCES work_versions (id) ON DELETE CASCADE,
    file_id UUID NOT NULL UNIQUE REFERENCES file_uploads (id) ON DELETE RESTRICT,
    position INTEGER NOT NULL CHECK (position >= 0 AND position < 5),
    PRIMARY KEY (work_version_id, file_id),
    UNIQUE (work_version_id, position)
);

CREATE TABLE work_version_comments (
    id UUID PRIMARY KEY,
    work_version_id UUID NOT NULL REFERENCES work_versions (id) ON DELETE CASCADE,
    author_role TEXT NOT NULL CHECK (author_role IN ('designer', 'client')),
    body TEXT NOT NULL CHECK (char_length(body) > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX work_version_comments_version_created_idx
    ON work_version_comments (work_version_id, created_at);

CREATE TABLE reviews (
    id UUID PRIMARY KEY,
    work_version_id UUID NOT NULL REFERENCES work_versions (id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Changes Requested')),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ,
    decision_note TEXT,
    CHECK (
        (status = 'Pending' AND decided_at IS NULL AND decision_note IS NULL)
        OR (status IN ('Approved', 'Changes Requested') AND decided_at IS NOT NULL AND decision_note IS NOT NULL AND char_length(decision_note) > 0)
    )
);

CREATE INDEX reviews_work_version_requested_idx ON reviews (work_version_id, requested_at);

CREATE TABLE change_offers (
    id UUID PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Accepted', 'Declined')),
    proposed_terms JSONB NOT NULL,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ,
    CHECK (
        (status = 'Pending' AND decided_at IS NULL)
        OR (status IN ('Accepted', 'Declined') AND decided_at IS NOT NULL)
    )
);

-- At most one Pending Change Offer per Project.
CREATE UNIQUE INDEX change_offers_one_pending_per_project_idx
    ON change_offers (project_id)
    WHERE status = 'Pending';

CREATE INDEX change_offers_project_sent_idx ON change_offers (project_id, sent_at);

CREATE TABLE final_deliveries (
    id UUID PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Accepted')),
    note TEXT,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    accepted_at TIMESTAMPTZ,
    CHECK (
        (status = 'Pending' AND accepted_at IS NULL)
        OR (status = 'Accepted' AND accepted_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX final_deliveries_one_pending_per_project_idx
    ON final_deliveries (project_id)
    WHERE status = 'Pending';

CREATE UNIQUE INDEX final_deliveries_one_accepted_per_project_idx
    ON final_deliveries (project_id)
    WHERE status = 'Accepted';

CREATE TABLE final_delivery_files (
    final_delivery_id UUID NOT NULL REFERENCES final_deliveries (id) ON DELETE CASCADE,
    file_id UUID NOT NULL UNIQUE REFERENCES file_uploads (id) ON DELETE RESTRICT,
    position INTEGER NOT NULL CHECK (position >= 0 AND position < 5),
    PRIMARY KEY (final_delivery_id, file_id),
    UNIQUE (final_delivery_id, position)
);

-- =============================================================================
-- PostgreSQL-backed Agent Queue & Processed Message Tracking (ADR 0005)
-- =============================================================================

CREATE TABLE agent_commands (
    id UUID PRIMARY KEY,
    command_type TEXT NOT NULL CHECK (command_type IN ('AnalyzeCommission', 'ResumeCommissionAnalysis')),
    schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version = 1),
    run_id UUID NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
    commission_id UUID NOT NULL REFERENCES commissions (id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    payload JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Claimed', 'Completed', 'DeadLettered')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    claimed_by TEXT,
    lease_expires_at TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX agent_commands_claimable_idx
    ON agent_commands (available_at, created_at, id)
    WHERE status IN ('Pending', 'Claimed');

CREATE TABLE agent_events (
    id UUID PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (
        event_type IN (
            'CommissionAnalysisStarted',
            'CommissionToolCallRecorded',
            'CommissionClarificationNeeded',
            'CommissionAnalysisCompleted',
            'CommissionAnalysisFailed'
        )
    ),
    schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version = 1),
    command_id UUID NOT NULL REFERENCES agent_commands (id) ON DELETE CASCADE,
    run_id UUID NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
    commission_id UUID NOT NULL REFERENCES commissions (id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    payload JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Claimed', 'Completed', 'DeadLettered')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts INTEGER NOT NULL DEFAULT 10 CHECK (max_attempts >= 1),
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    claimed_by TEXT,
    lease_expires_at TIMESTAMPTZ,
    last_error TEXT,
    occurred_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX agent_events_claimable_idx
    ON agent_events (available_at, created_at, id)
    WHERE status IN ('Pending', 'Claimed');

CREATE TABLE processed_events (
    event_id UUID PRIMARY KEY,
    event_type TEXT NOT NULL,
    commission_id UUID NOT NULL REFERENCES commissions (id) ON DELETE CASCADE,
    run_id UUID NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE agent_workflow.workflow_checkpoints (
    run_id UUID PRIMARY KEY,
    commission_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    status TEXT NOT NULL,
    state JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE agent_workflow.processed_commands (
    command_id UUID PRIMARY KEY,
    command_type TEXT NOT NULL,
    run_id UUID NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- Scoped Read Views for Commission Agent (omitting PII/credentials/tokens)
-- =============================================================================

CREATE VIEW agent_briefs AS
SELECT
    b.id,
    b.commission_id,
    c.workspace_id,
    b.version,
    b.client_name,
    b.description,
    b.preferred_deadline,
    b.budget_amount,
    b.budget_currency,
    b.answers,
    b.submitted_at
FROM briefs b
JOIN commissions c ON c.id = b.commission_id;

CREATE VIEW agent_brief_attachments AS
SELECT
    ba.brief_id,
    b.commission_id,
    c.workspace_id,
    f.id AS file_id,
    f.file_name,
    f.content_type,
    f.size_bytes,
    ba.position
FROM brief_attachments ba
JOIN briefs b ON b.id = ba.brief_id
JOIN commissions c ON c.id = b.commission_id
JOIN file_uploads f ON f.id = ba.file_id;

-- +goose Down

DROP VIEW IF EXISTS agent_brief_attachments;
DROP VIEW IF EXISTS agent_briefs;

DROP TABLE IF EXISTS agent_workflow.processed_commands;
DROP TABLE IF EXISTS agent_workflow.workflow_checkpoints;
DROP TABLE IF EXISTS processed_events;
DROP TABLE IF EXISTS agent_events;
DROP TABLE IF EXISTS agent_commands;

DROP TABLE IF EXISTS final_delivery_files;
DROP TABLE IF EXISTS final_deliveries;
DROP TABLE IF EXISTS change_offers;
DROP TABLE IF EXISTS reviews;
DROP TABLE IF EXISTS work_version_comments;
DROP TABLE IF EXISTS work_version_files;
DROP TABLE IF EXISTS work_versions;
DROP TABLE IF EXISTS milestones;

ALTER TABLE IF EXISTS file_uploads DROP CONSTRAINT IF EXISTS file_uploads_project_id_fkey;

DROP TABLE IF EXISTS projects;
DROP TABLE IF EXISTS agreements;
DROP TABLE IF EXISTS holds;
DROP TABLE IF EXISTS proposal_versions;
DROP TABLE IF EXISTS drafts;

DROP TABLE IF EXISTS clarifications;
DROP TABLE IF EXISTS agent_tool_calls;
DROP TABLE IF EXISTS agent_runs;
DROP TABLE IF EXISTS brief_attachments;
DROP TABLE IF EXISTS briefs;
DROP TABLE IF EXISTS guest_sessions;
DROP TABLE IF EXISTS guest_verification_tokens;
DROP TABLE IF EXISTS commissions;

DROP TABLE IF EXISTS service_samples;
DROP TABLE IF EXISTS file_uploads;
DROP TABLE IF EXISTS service_brief_questions;
DROP TABLE IF EXISTS service_add_ons;
DROP TABLE IF EXISTS services;
DROP TABLE IF EXISTS demo_reset_locks;
DROP TABLE IF EXISTS workspaces;

DROP TABLE IF EXISTS designer_sessions;
DROP TABLE IF EXISTS designers;

DROP SCHEMA IF EXISTS agent_workflow CASCADE;
