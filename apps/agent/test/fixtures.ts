import type pg from 'pg'

import type { WorkingSchedule } from '../src/calculators/working-hours.ts'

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

export const MON_TO_FRI_JAKARTA: WorkingSchedule = {
  calendarExceptions: [],
  timeZone: 'Asia/Jakarta',
  workingHours: (['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as const).map(
    dayOfWeek => ({
      dayOfWeek,
      endTime: '17:00',
      startTime: '09:00',
    }),
  ),
}

export async function seedSyntheticWorkspaces(adminPool: pg.Pool): Promise<void> {
  const a = WORKSPACE_A
  const b = WORKSPACE_B
  const workingHours = JSON.stringify(MON_TO_FRI_JAKARTA.workingHours)
  for (const [workspace, slug, demo, revisions, extraPrice, terms] of [
    [a, 'alpha', true, 2, 75000, 'Ketentuan default workspace A.'],
    [b, 'beta', false, 1, 50000, 'Ketentuan rahasia workspace B.'],
  ] as const) {
    await adminPool.query(
      `INSERT INTO designers (id, email, password_hash, is_demo_locked)
       VALUES ($1, $2, 'not-a-real-hash', $3)`,
      [workspace.designerId, `${slug}@beresin.test`, demo],
    )
    await adminPool.query(
      `INSERT INTO workspaces (
         id, designer_id, designer_slug, is_demo, currency, intake_open, time_zone,
         working_hours, calendar_exceptions, capacity_soft_limit,
         default_policy_included_revisions, default_policy_extra_revision_price, default_policy_terms
       ) VALUES ($1, $2, $3, $4, 'IDR', TRUE, $5, $6::jsonb, '[]'::jsonb, 2, $7, $8, $9)`,
      [
        workspace.workspaceId,
        workspace.designerId,
        `${slug}-studio`,
        demo,
        MON_TO_FRI_JAKARTA.timeZone,
        workingHours,
        revisions,
        extraPrice,
        terms,
      ],
    )
  }

  const services = [
    {
      id: a.avatarServiceId,
      basePrice: 350000,
      commercialFee: ['fixed', 200000, null],
      description: 'Ilustrasi setengah badan untuk avatar pribadi.',
      milestones: ['Sketsa', 'Pewarnaan', 'Penyerahan'],
      rushBasisPoints: 2000,
      slug: 'ilustrasi-avatar',
      title: 'Ilustrasi Avatar Karakter',
      turnaroundDays: 5,
      workspaceId: a.workspaceId,
    },
    {
      id: a.mascotServiceId,
      basePrice: 800000,
      commercialFee: ['percentage', null, 3000],
      description: 'Maskot karakter orisinal untuk promosi brand.',
      milestones: ['Konsep maskot', 'Sketsa', 'Pewarnaan', 'Penyerahan'],
      policy: [2, 150000, 'Hak pakai komersial wajib dikonfirmasi sebelum pengiriman.'],
      rushBasisPoints: 2000,
      slug: 'ilustrasi-maskot',
      title: 'Ilustrasi Maskot Brand',
      turnaroundDays: 10,
      workspaceId: a.workspaceId,
    },
    {
      id: b.serviceId,
      basePrice: 900000,
      commercialFee: ['fixed', 300000, null],
      description: 'Layanan milik workspace B.',
      milestones: ['Konsep', 'Final'],
      rushBasisPoints: null,
      slug: 'desain-rahasia',
      title: 'Desain Rahasia B',
      turnaroundDays: 4,
      workspaceId: b.workspaceId,
    },
  ]
  for (const service of services) {
    await adminPool.query(
      `INSERT INTO services (
         id, workspace_id, slug, title, description, intake_open, base_price, estimated_turnaround_days,
         commercial_usage_fee_type, commercial_usage_fee_amount, commercial_usage_fee_basis_points,
         rush_fee_type, rush_fee_basis_points, policy_source, policy_included_revisions,
         policy_extra_revision_price, policy_terms, default_milestone_labels
       ) VALUES ($1, $2, $3, $4, $5, TRUE, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb)`,
      [
        service.id,
        service.workspaceId,
        service.slug,
        service.title,
        service.description,
        service.basePrice,
        service.turnaroundDays,
        ...service.commercialFee,
        service.rushBasisPoints === null ? null : 'percentage',
        service.rushBasisPoints,
        service.policy ? 'serviceSpecific' : 'workspaceDefault',
        ...(service.policy ?? [null, null, null]),
        JSON.stringify(service.milestones),
      ],
    )
  }
  await adminPool.query(
    `INSERT INTO service_add_ons (id, service_id, key, label, price, position)
     VALUES ($1, $2, 'format-media-sosial', 'Format media sosial', 150000, 0)`,
    [a.mascotAddOnId, a.mascotServiceId],
  )

  const insertCommission = async (id: string, serviceId: string, status = 'Open') => {
    await adminPool.query(
      `INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
       SELECT $1, workspace_id, id, title, $3 FROM services WHERE id = $2`,
      [id, serviceId, status],
    )
  }
  const briefs = [
    {
      name: 'Dina Maharani',
      budget: 400000,
      deadline: '2027-01-12',
      description: 'Ilustrasi setengah badan satu karakter untuk avatar pribadi.',
      email: 'dina.private@example.com',
      ids: [a.clearBriefId, a.clearCommissionId, a.avatarServiceId, a.clearRunId, a.workspaceId],
      answers: [
        {
          type: 'single_choice',
          prompt: 'Tujuan penggunaan?',
          questionKey: 'tujuan-penggunaan',
          value: 'Pribadi',
        },
      ],
    },
    {
      name: 'Bagas Wijaya',
      answers: [],
      budget: 1500000,
      deadline: '2027-01-15',
      description: 'Maskot untuk promosi pembukaan kedai kopi.',
      email: 'bagas.private@example.com',
      ids: [
        a.ambiguousBriefId,
        a.ambiguousCommissionId,
        a.mascotServiceId,
        a.ambiguousRunId,
        a.workspaceId,
      ],
    },
    {
      name: 'Klien Rahasia',
      answers: [],
      budget: null,
      deadline: null,
      description: 'Brief rahasia milik workspace B.',
      email: 'secret@workspace-b.test',
      ids: [b.briefId, b.commissionId, b.serviceId, b.runId, b.workspaceId],
    },
  ] as const
  for (const {
    ids: [briefId, commissionId, serviceId, runId, workspaceId],
    name,
    email,
    description,
    deadline,
    budget,
    answers,
  } of briefs) {
    await insertCommission(commissionId, serviceId)
    await adminPool.query(
      `INSERT INTO briefs (
         id, commission_id, version, client_name, client_email, description,
         preferred_deadline, budget_amount, budget_currency, answers
       ) VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
      [
        briefId,
        commissionId,
        name,
        email,
        description,
        deadline,
        budget,
        budget === null ? null : 'IDR',
        JSON.stringify(answers),
      ],
    )
    await adminPool.query(
      `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
       VALUES ($1, $2, $3, 1, 'Queued')`,
      [runId, commissionId, workspaceId],
    )
  }

  const insertProposal = async (
    suffix: string,
    commissionId: string,
    status: 'Accepted' | 'Valid',
    expiresAt: string,
  ) => {
    const id = `22000000-0000-4000-8000-0000000000${suffix}`
    await adminPool.query(
      `INSERT INTO proposal_versions (id, commission_id, version, status, terms, sent_at, expires_at)
       VALUES ($1, $2, 1, $3, '{}'::jsonb, '2027-01-01T00:00:00Z', $4)`,
      [id, commissionId, status, expiresAt],
    )
    return id
  }
  // Two active Projects and a completed Project that is excluded from Capacity.
  for (const [suffix, commissionId, status, startDate, deliveryDate] of [
    ['11', a.project1CommissionId, 'In Progress', '2027-01-12', '2027-01-21'],
    ['12', a.project2CommissionId, 'To Do', '2027-01-12', '2027-01-26'],
    ['14', a.completedProjectCommissionId, 'Completed', '2027-01-05', '2027-01-20'],
  ]) {
    await insertCommission(
      commissionId,
      a.mascotServiceId,
      status === 'Completed' ? 'Completed' : 'Agreed',
    )
    const proposalId = await insertProposal(
      suffix,
      commissionId,
      'Accepted',
      '2027-01-04T00:00:00Z',
    )
    const agreementId = `24000000-0000-4000-8000-0000000000${suffix}`
    await adminPool.query(
      `INSERT INTO agreements (id, commission_id, proposal_version_id, terms, accepted_at)
       VALUES ($1, $2, $3, '{}'::jsonb, '2027-01-02T00:00:00Z')`,
      [agreementId, commissionId, proposalId],
    )
    await adminPool.query(
      `INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms, start_date, delivery_date)
       VALUES ($1, $2, $3, $4, $5, '{}'::jsonb, $6, $7)`,
      [
        `25000000-0000-4000-8000-0000000000${suffix}`,
        commissionId,
        a.workspaceId,
        agreementId,
        status,
        startDate,
        deliveryDate,
      ],
    )
  }

  // Capacity includes the active Hold but excludes expired and own Holds.
  for (const [suffix, commissionId, startDate, deliveryDate, expiresAt] of [
    ['13', a.activeHoldCommissionId, '2027-01-14', '2027-01-27', '2027-01-08T00:00:00Z'],
    ['15', a.expiredHoldCommissionId, '2027-01-14', '2027-01-27', '2027-01-04T00:00:00Z'],
    ['02', a.ambiguousCommissionId, '2027-01-05', '2027-01-15', '2027-01-08T00:00:00Z'],
  ] as const) {
    if (commissionId !== a.ambiguousCommissionId)
      await insertCommission(commissionId, a.mascotServiceId)
    const proposalId = await insertProposal(suffix, commissionId, 'Valid', expiresAt)
    await adminPool.query(
      `INSERT INTO holds (id, commission_id, workspace_id, proposal_version_id, status, start_date, delivery_date, expires_at)
       VALUES ($1, $2, $3, $4, 'Active', $5, $6, $7)`,
      [
        `23000000-0000-4000-8000-0000000000${suffix}`,
        commissionId,
        a.workspaceId,
        proposalId,
        startDate,
        deliveryDate,
        expiresAt,
      ],
    )
  }
}

async function insertAgentCommand(
  adminPool: pg.Pool,
  params: {
    commandId: string
    commandType: 'AnalyzeCommission' | 'ResumeCommissionAnalysis'
    commissionId: string
    payload: Record<string, unknown>
    runId: string
    workspaceId: string
  },
): Promise<void> {
  await adminPool.query(
    `INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id, payload)
     VALUES ($1, $2, 1, $3, $4, $5, $6::jsonb)`,
    [
      params.commandId,
      params.commandType,
      params.runId,
      params.commissionId,
      params.workspaceId,
      JSON.stringify(params.payload),
    ],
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
  await insertAgentCommand(adminPool, {
    commandId: params.commandId,
    commandType: 'AnalyzeCommission',
    commissionId: params.commissionId,
    runId: params.runId,
    workspaceId: params.workspaceId,
    payload: {
      type: 'AnalyzeCommission',
      briefVersion,
      commandId: params.commandId,
      commissionId: params.commissionId,
      runId: params.runId,
      schemaVersion: 1,
      workspaceId: params.workspaceId,
    },
  })
}

export async function enqueueResumeCommand(
  adminPool: pg.Pool,
  params: {
    clarificationId: string
    commandId: string
    commissionId: string
    replyRevision: number
    runId: string
    workspaceId: string
  },
): Promise<void> {
  await insertAgentCommand(adminPool, {
    commandId: params.commandId,
    commandType: 'ResumeCommissionAnalysis',
    commissionId: params.commissionId,
    runId: params.runId,
    workspaceId: params.workspaceId,
    payload: {
      type: 'ResumeCommissionAnalysis',
      clarificationId: params.clarificationId,
      commandId: params.commandId,
      commissionId: params.commissionId,
      replyRevision: params.replyRevision,
      runId: params.runId,
      schemaVersion: 1,
      workspaceId: params.workspaceId,
    },
  })
}
