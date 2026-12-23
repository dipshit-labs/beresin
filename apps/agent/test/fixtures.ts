import type pg from 'pg'

export const FIXTURE_REFERENCE_TIME = new Date('2027-01-05T03:00:00Z') // 10:00 WIB on Tue 2027-01-05

export const WORKSPACE_A = {
  activeHoldCommissionId: '20000000-0000-4000-8000-000000000013',
  ambiguousBriefId: '21000000-0000-4000-8000-000000000002',
  ambiguousCommandId: '40000000-0000-4000-8000-000000000002',
  ambiguousCommissionId: '20000000-0000-4000-8000-000000000002',
  ambiguousRunId: '30000000-0000-4000-8000-000000000002',
  avatarServiceId: '11000000-0000-4000-8000-000000000001',
  clearBriefId: '21000000-0000-4000-8000-000000000001',
  clearCommandId: '40000000-0000-4000-8000-000000000001',
  clearCommissionId: '20000000-0000-4000-8000-000000000001',
  clearRunId: '30000000-0000-4000-8000-000000000001',
  completedProjectCommissionId: '20000000-0000-4000-8000-000000000014',
  designerId: '10000000-0000-4000-8000-000000000000',
  expiredHoldCommissionId: '20000000-0000-4000-8000-000000000015',
  mascotAddOnId: '90000000-0000-4000-8000-000000000001',
  mascotServiceId: '11000000-0000-4000-8000-000000000002',
  ownHoldId: '23000000-0000-4000-8000-000000000002',
  project1CommissionId: '20000000-0000-4000-8000-000000000011',
  project2CommissionId: '20000000-0000-4000-8000-000000000012',
  workspaceId: '10000000-0000-4000-8000-000000000001',
} as const

export const WORKSPACE_B = {
  briefId: 'a3000000-0000-4000-8000-000000000001',
  commissionId: 'a2000000-0000-4000-8000-000000000001',
  designerId: 'a0000000-0000-4000-8000-000000000000',
  runId: 'a4000000-0000-4000-8000-000000000001',
  serviceId: 'a1000000-0000-4000-8000-000000000001',
  workspaceId: 'a0000000-0000-4000-8000-000000000001',
} as const

const MON_TO_FRI_HOURS = JSON.stringify([
  { dayOfWeek: 'monday', endTime: '17:00', startTime: '09:00' },
  { dayOfWeek: 'tuesday', endTime: '17:00', startTime: '09:00' },
  { dayOfWeek: 'wednesday', endTime: '17:00', startTime: '09:00' },
  { dayOfWeek: 'thursday', endTime: '17:00', startTime: '09:00' },
  { dayOfWeek: 'friday', endTime: '17:00', startTime: '09:00' },
])

export async function seedSyntheticWorkspaces(adminPool: pg.Pool): Promise<void> {
  // Workspace A
  await adminPool.query(
    `INSERT INTO designers (id, email, password_hash, is_demo_locked)
     VALUES ($1, 'alpha@beresin.test', 'not-a-real-hash', TRUE)`,
    [WORKSPACE_A.designerId],
  )
  await adminPool.query(
    `INSERT INTO workspaces (
       id, designer_id, designer_slug, is_demo, currency, intake_open, time_zone,
       working_hours, calendar_exceptions, capacity_soft_limit,
       default_policy_included_revisions, default_policy_extra_revision_price, default_policy_terms
     ) VALUES (
       $1, $2, 'alpha-studio', TRUE, 'IDR', TRUE, 'Asia/Jakarta',
       $3::jsonb, '[]'::jsonb, 2,
       2, 75000, 'Ketentuan default workspace A.'
     )`,
    [WORKSPACE_A.workspaceId, WORKSPACE_A.designerId, MON_TO_FRI_HOURS],
  )

  // Service 1: Avatar (workspaceDefault policy)
  await adminPool.query(
    `INSERT INTO services (
       id, workspace_id, slug, title, description, intake_open,
       base_price, estimated_turnaround_days,
       commercial_usage_fee_type, commercial_usage_fee_amount,
       rush_fee_type, rush_fee_basis_points,
       policy_source, default_milestone_labels
     ) VALUES (
       $1, $2, 'ilustrasi-avatar', 'Ilustrasi Avatar Karakter',
       'Ilustrasi setengah badan untuk avatar pribadi.', TRUE,
       350000, 5,
       'fixed', 200000,
       'percentage', 2000,
       'workspaceDefault', '["Sketsa","Pewarnaan","Penyerahan"]'::jsonb
     )`,
    [WORKSPACE_A.avatarServiceId, WORKSPACE_A.workspaceId],
  )

  // Service 2: Mascot (serviceSpecific policy)
  await adminPool.query(
    `INSERT INTO services (
       id, workspace_id, slug, title, description, intake_open,
       base_price, estimated_turnaround_days,
       commercial_usage_fee_type, commercial_usage_fee_basis_points,
       rush_fee_type, rush_fee_basis_points,
       policy_source, policy_included_revisions, policy_extra_revision_price, policy_terms,
       default_milestone_labels
     ) VALUES (
       $1, $2, 'ilustrasi-maskot', 'Ilustrasi Maskot Brand',
       'Maskot karakter orisinal untuk promosi brand.', TRUE,
       800000, 10,
       'percentage', 3000,
       'percentage', 2000,
       'serviceSpecific', 2, 150000, 'Hak pakai komersial wajib dikonfirmasi sebelum pengiriman.',
       '["Konsep maskot","Sketsa","Pewarnaan","Penyerahan"]'::jsonb
     )`,
    [WORKSPACE_A.mascotServiceId, WORKSPACE_A.workspaceId],
  )
  await adminPool.query(
    `INSERT INTO service_add_ons (id, service_id, key, label, price, position)
     VALUES ($1, $2, 'format-media-sosial', 'Format media sosial', 150000, 0)`,
    [WORKSPACE_A.mascotAddOnId, WORKSPACE_A.mascotServiceId],
  )

  // Clear Commission in Workspace A (deadline 2027-01-29 is after all active commitments)
  await adminPool.query(
    `INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
     VALUES ($1, $2, $3, 'Ilustrasi Avatar Karakter', 'Open')`,
    [WORKSPACE_A.clearCommissionId, WORKSPACE_A.workspaceId, WORKSPACE_A.avatarServiceId],
  )
  await adminPool.query(
    `INSERT INTO briefs (
       id, commission_id, version, client_name, client_email, description,
       preferred_deadline, budget_amount, budget_currency, answers
     ) VALUES (
       $1, $2, 1, 'Dina Maharani', 'dina.private@example.com',
       'Ilustrasi setengah badan satu karakter untuk avatar pribadi.',
       '2027-01-12', 400000, 'IDR',
       '[{"questionKey":"tujuan-penggunaan","prompt":"Tujuan penggunaan?","type":"single_choice","value":"Pribadi"}]'::jsonb
     )`,
    [WORKSPACE_A.clearBriefId, WORKSPACE_A.clearCommissionId],
  )
  await adminPool.query(
    `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
     VALUES ($1, $2, $3, 1, 'Queued')`,
    [WORKSPACE_A.clearRunId, WORKSPACE_A.clearCommissionId, WORKSPACE_A.workspaceId],
  )

  // Ambiguous commercial Commission in Workspace A (overlapping deadline 2027-01-15)
  await adminPool.query(
    `INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
     VALUES ($1, $2, $3, 'Ilustrasi Maskot Brand', 'Open')`,
    [WORKSPACE_A.ambiguousCommissionId, WORKSPACE_A.workspaceId, WORKSPACE_A.mascotServiceId],
  )
  await adminPool.query(
    `INSERT INTO briefs (
       id, commission_id, version, client_name, client_email, description,
       preferred_deadline, budget_amount, budget_currency, answers
     ) VALUES (
       $1, $2, 1, 'Bagas Wijaya', 'bagas.private@example.com',
       'Maskot untuk promosi pembukaan kedai kopi.',
       '2027-01-15', 1500000, 'IDR', '[]'::jsonb
     )`,
    [WORKSPACE_A.ambiguousBriefId, WORKSPACE_A.ambiguousCommissionId],
  )
  await adminPool.query(
    `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
     VALUES ($1, $2, $3, 1, 'Queued')`,
    [WORKSPACE_A.ambiguousRunId, WORKSPACE_A.ambiguousCommissionId, WORKSPACE_A.workspaceId],
  )

  // Helper to seed an active or completed Project
  const insertProject = async (
    suffix: string,
    commissionId: string,
    status: string,
    startDate: string,
    deliveryDate: string,
  ) => {
    const proposalId = `22000000-0000-4000-8000-0000000000${suffix}`
    const agreementId = `24000000-0000-4000-8000-0000000000${suffix}`
    const projectId = `25000000-0000-4000-8000-0000000000${suffix}`

    await adminPool.query(
      `INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
       VALUES ($1, $2, $3, 'Ilustrasi Maskot Brand', $4)`,
      [
        commissionId,
        WORKSPACE_A.workspaceId,
        WORKSPACE_A.mascotServiceId,
        status === 'Completed' ? 'Completed' : 'Agreed',
      ],
    )
    await adminPool.query(
      `INSERT INTO proposal_versions (id, commission_id, version, status, terms, sent_at, expires_at)
       VALUES ($1, $2, 1, 'Accepted', '{}'::jsonb, '2027-01-01T00:00:00Z', '2027-01-04T00:00:00Z')`,
      [proposalId, commissionId],
    )
    await adminPool.query(
      `INSERT INTO agreements (id, commission_id, proposal_version_id, terms, accepted_at)
       VALUES ($1, $2, $3, '{}'::jsonb, '2027-01-02T00:00:00Z')`,
      [agreementId, commissionId, proposalId],
    )
    await adminPool.query(
      `INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms, start_date, delivery_date)
       VALUES ($1, $2, $3, $4, $5, '{}'::jsonb, $6, $7)`,
      [
        projectId,
        commissionId,
        WORKSPACE_A.workspaceId,
        agreementId,
        status,
        startDate,
        deliveryDate,
      ],
    )
  }

  // 2 overlapping active Projects matching fixture 07-analysis-completed.json
  await insertProject(
    '11',
    WORKSPACE_A.project1CommissionId,
    'In Progress',
    '2027-01-12',
    '2027-01-21',
  )
  await insertProject('12', WORKSPACE_A.project2CommissionId, 'To Do', '2027-01-12', '2027-01-26')
  // 1 completed Project that MUST be excluded
  await insertProject(
    '14',
    WORKSPACE_A.completedProjectCommissionId,
    'Completed',
    '2027-01-05',
    '2027-01-20',
  )

  // 1 active non-expired Hold matching fixture 07-analysis-completed.json
  const insertHold = async (
    suffix: string,
    commissionId: string,
    status: string,
    startDate: string,
    deliveryDate: string,
    expiresAt: string,
    createCommission = true,
  ) => {
    const proposalId = `22000000-0000-4000-8000-0000000000${suffix}`
    const holdId = `23000000-0000-4000-8000-0000000000${suffix}`
    if (createCommission) {
      await adminPool.query(
        `INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
         VALUES ($1, $2, $3, 'Ilustrasi Maskot Brand', 'Open')`,
        [commissionId, WORKSPACE_A.workspaceId, WORKSPACE_A.mascotServiceId],
      )
    }
    await adminPool.query(
      `INSERT INTO proposal_versions (id, commission_id, version, status, terms, sent_at, expires_at)
       VALUES ($1, $2, 1, 'Valid', '{}'::jsonb, '2027-01-01T00:00:00Z', $3)`,
      [proposalId, commissionId, expiresAt],
    )
    await adminPool.query(
      `INSERT INTO holds (id, commission_id, workspace_id, proposal_version_id, status, start_date, delivery_date, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        holdId,
        commissionId,
        WORKSPACE_A.workspaceId,
        proposalId,
        status,
        startDate,
        deliveryDate,
        expiresAt,
      ],
    )
  }

  await insertHold(
    '13',
    WORKSPACE_A.activeHoldCommissionId,
    'Active',
    '2027-01-14',
    '2027-01-27',
    '2027-01-08T00:00:00Z',
  )
  // 1 expired Hold that MUST be excluded
  await insertHold(
    '15',
    WORKSPACE_A.expiredHoldCommissionId,
    'Active',
    '2027-01-14',
    '2027-01-27',
    '2027-01-04T00:00:00Z',
  )
  // Current ambiguous Commission's own Hold that MUST be excluded
  await insertHold(
    '02',
    WORKSPACE_A.ambiguousCommissionId,
    'Active',
    '2027-01-05',
    '2027-01-15',
    '2027-01-08T00:00:00Z',
    false,
  )

  // Workspace B (isolated second Designer)
  await adminPool.query(
    `INSERT INTO designers (id, email, password_hash, is_demo_locked)
     VALUES ($1, 'beta@beresin.test', 'not-a-real-hash', FALSE)`,
    [WORKSPACE_B.designerId],
  )
  await adminPool.query(
    `INSERT INTO workspaces (
       id, designer_id, designer_slug, is_demo, currency, intake_open, time_zone,
       working_hours, calendar_exceptions, capacity_soft_limit,
       default_policy_included_revisions, default_policy_extra_revision_price, default_policy_terms
     ) VALUES (
       $1, $2, 'beta-studio', FALSE, 'IDR', TRUE, 'Asia/Jakarta',
       $3::jsonb, '[]'::jsonb, 2,
       1, 50000, 'Ketentuan rahasia workspace B.'
     )`,
    [WORKSPACE_B.workspaceId, WORKSPACE_B.designerId, MON_TO_FRI_HOURS],
  )
  await adminPool.query(
    `INSERT INTO services (
       id, workspace_id, slug, title, description, intake_open,
       base_price, estimated_turnaround_days,
       commercial_usage_fee_type, commercial_usage_fee_amount,
       policy_source, default_milestone_labels
     ) VALUES (
       $1, $2, 'desain-rahasia', 'Desain Rahasia B',
       'Layanan milik workspace B.', TRUE,
       900000, 4,
       'fixed', 300000,
       'workspaceDefault', '["Konsep","Final"]'::jsonb
     )`,
    [WORKSPACE_B.serviceId, WORKSPACE_B.workspaceId],
  )
  await adminPool.query(
    `INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
     VALUES ($1, $2, $3, 'Desain Rahasia B', 'Open')`,
    [WORKSPACE_B.commissionId, WORKSPACE_B.workspaceId, WORKSPACE_B.serviceId],
  )
  await adminPool.query(
    `INSERT INTO briefs (id, commission_id, version, client_name, client_email, description)
     VALUES ($1, $2, 1, 'Klien Rahasia', 'secret@workspace-b.test', 'Brief rahasia milik workspace B.')`,
    [WORKSPACE_B.briefId, WORKSPACE_B.commissionId],
  )
  await adminPool.query(
    `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
     VALUES ($1, $2, $3, 1, 'Queued')`,
    [WORKSPACE_B.runId, WORKSPACE_B.commissionId, WORKSPACE_B.workspaceId],
  )
}

export async function enqueueAnalyzeCommand(
  adminPool: pg.Pool,
  params: {
    briefVersion?: number
    commandId: string
    commissionId: string
    runId: string
    workspaceId: string
  },
): Promise<void> {
  const briefVersion = params.briefVersion ?? 1
  const payload = {
    type: 'AnalyzeCommission',
    briefVersion,
    commandId: params.commandId,
    commissionId: params.commissionId,
    runId: params.runId,
    schemaVersion: 1,
    workspaceId: params.workspaceId,
  }
  await adminPool.query(
    `INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id, payload)
     VALUES ($1, 'AnalyzeCommission', 1, $2, $3, $4, $5::jsonb)`,
    [
      params.commandId,
      params.runId,
      params.commissionId,
      params.workspaceId,
      JSON.stringify(payload),
    ],
  )
}
