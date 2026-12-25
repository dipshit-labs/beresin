package seed

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/argon2"
)

// Demo account defaults for the isolated shared competition demo Workspace.
const (
	DemoDesignerEmail    = "demo@beresin.app"
	DemoDesignerPassword = "demo-beresin-password"
	DemoDesignerSlug     = "demo-studio"
	DemoTimeZone         = "Asia/Jakarta"
	DemoCurrency         = "IDR"
)

// Deterministic UUIDs for the shared demo Workspace fixtures.
var (
	DemoDesignerID  = uuid.MustParse("10000000-0000-4000-8000-000000000000")
	DemoWorkspaceID = uuid.MustParse("10000000-0000-4000-8000-000000000001")

	DemoServiceAvatarID = uuid.MustParse("11000000-0000-4000-8000-000000000001")
	DemoServiceMascotID = uuid.MustParse("11000000-0000-4000-8000-000000000002")
	DemoServicePosterID = uuid.MustParse("11000000-0000-4000-8000-000000000003")

	DemoAddOnAvatarBgID     = uuid.MustParse("90000000-0000-4000-8000-000000000000")
	DemoAddOnMascotSocialID = uuid.MustParse("90000000-0000-4000-8000-000000000001")
	DemoAddOnPosterPrintID  = uuid.MustParse("90000000-0000-4000-8000-000000000002")

	DemoQuestionAvatarStyleID   = uuid.MustParse("91000000-0000-4000-8000-000000000001")
	DemoQuestionMascotChannelID = uuid.MustParse("91000000-0000-4000-8000-000000000002")
	DemoQuestionPosterSizeID    = uuid.MustParse("91000000-0000-4000-8000-000000000003")

	// Clear Request ready for Draft review.
	DemoClearCommissionID = uuid.MustParse("20000000-0000-4000-8000-000000000001")
	DemoClearBriefID      = uuid.MustParse("21000000-0000-4000-8000-000000000001")
	DemoClearRunID        = uuid.MustParse("30000000-0000-4000-8000-000000000001")
	DemoClearToolCall1ID  = uuid.MustParse("31000000-0000-4000-8000-000000000001")
	DemoClearToolCall2ID  = uuid.MustParse("31000000-0000-4000-8000-000000000002")
	DemoClearToolCall3ID  = uuid.MustParse("31000000-0000-4000-8000-000000000003")

	// Ambiguous Request with unclear commercial usage rights and deadline overlap.
	DemoAmbiguousCommissionID    = uuid.MustParse("20000000-0000-4000-8000-000000000002")
	DemoAmbiguousBriefID         = uuid.MustParse("21000000-0000-4000-8000-000000000002")
	DemoAmbiguousRunID           = uuid.MustParse("30000000-0000-4000-8000-000000000002")
	DemoAmbiguousToolCall1ID     = uuid.MustParse("31000000-0000-4000-8000-000000000004")
	DemoAmbiguousToolCall2ID     = uuid.MustParse("31000000-0000-4000-8000-000000000005")
	DemoAmbiguousClarificationID = uuid.MustParse("60000000-0000-4000-8000-000000000001")
	DemoAmbiguousQuestionID      = uuid.MustParse("70000000-0000-4000-8000-000000000001")

	// Active overlapping Project 1 (In Progress).
	DemoProject1CommissionID = uuid.MustParse("20000000-0000-4000-8000-000000000011")
	DemoProject1BriefID      = uuid.MustParse("21000000-0000-4000-8000-000000000011")
	DemoProject1RunID        = uuid.MustParse("30000000-0000-4000-8000-000000000011")
	DemoProject1ProposalID   = uuid.MustParse("22000000-0000-4000-8000-000000000011")
	DemoProject1HoldID       = uuid.MustParse("23000000-0000-4000-8000-000000000011")
	DemoProject1AgreementID  = uuid.MustParse("24000000-0000-4000-8000-000000000011")
	DemoProject1ID           = uuid.MustParse("25000000-0000-4000-8000-000000000011")

	// Active overlapping Project 2 (To Do).
	DemoProject2CommissionID = uuid.MustParse("20000000-0000-4000-8000-000000000012")
	DemoProject2BriefID      = uuid.MustParse("21000000-0000-4000-8000-000000000012")
	DemoProject2RunID        = uuid.MustParse("30000000-0000-4000-8000-000000000012")
	DemoProject2ProposalID   = uuid.MustParse("22000000-0000-4000-8000-000000000012")
	DemoProject2HoldID       = uuid.MustParse("23000000-0000-4000-8000-000000000012")
	DemoProject2AgreementID  = uuid.MustParse("24000000-0000-4000-8000-000000000012")
	DemoProject2ID           = uuid.MustParse("25000000-0000-4000-8000-000000000012")
)

// Options controls deterministic seeding of the demo Workspace.
type Options struct {
	// ReferenceTime anchors seeded Project windows and Request deadlines.
	// When zero, time.Now() in Asia/Jakarta is used.
	ReferenceTime time.Time
}

// SeedDemo idempotently resets and populates the isolated shared demo Workspace.
// Non-demo Workspaces and their records are never modified.
func SeedDemo(ctx context.Context, pool *pgxpool.Pool, opts Options) error {
	return NewResetter(pool, nil, nil).run(ctx, opts, initialSeed)
}

func (s *Resetter) seed(ctx context.Context, conn *pgxpool.Conn, opts Options, mode resetMode) error {
	jakarta, err := time.LoadLocation(DemoTimeZone)
	if err != nil {
		return fmt.Errorf("loading timezone %s: %w", DemoTimeZone, err)
	}

	resetAt := time.Now().In(jakarta)
	ref := opts.ReferenceTime
	if ref.IsZero() {
		ref = resetAt
	} else {
		ref = ref.In(jakarta)
	}
	refDate := time.Date(ref.Year(), ref.Month(), ref.Day(), 0, 0, 0, 0, jakarta)

	tx, err := conn.Begin(ctx)
	if err != nil {
		return fmt.Errorf("starting demo seed transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	proceed, err := s.prepareReset(ctx, tx, resetAt, mode)
	if err != nil || !proceed {
		return err
	}
	if err := s.scheduleStorageCleanup(ctx, tx); err != nil {
		return err
	}
	if err := clearDemoWorkspaceData(ctx, tx); err != nil {
		return err
	}
	if err := upsertDemoWorkspace(ctx, tx, ref, resetAt); err != nil {
		return err
	}
	if err := seedDemoServices(ctx, tx); err != nil {
		return err
	}
	if err := seedActiveProjects(ctx, tx, refDate, ref); err != nil {
		return err
	}
	if err := seedClearRequest(ctx, tx, refDate, ref); err != nil {
		return err
	}
	if err := seedAmbiguousRequest(ctx, tx, refDate, ref); err != nil {
		return err
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO requests (commission_id, submitted_at)
		SELECT b.commission_id, b.submitted_at
		FROM briefs b JOIN commissions c ON c.id = b.commission_id
		WHERE c.workspace_id = $1
	`, DemoWorkspaceID); err != nil {
		return fmt.Errorf("seeding demo Requests: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("committing demo seed transaction: %w", err)
	}
	return nil
}

func deterministicDemoPasswordHash() string {
	// Fixed salt keeps the seeded demo Designer row deterministic across resets.
	const (
		memory      = 64 * 1024
		iterations  = 3
		parallelism = 2
		keyLength   = 32
	)
	salt := []byte("beresin-demo-001")
	hash := argon2.IDKey([]byte(DemoDesignerPassword), salt, iterations, memory, parallelism, keyLength)
	return fmt.Sprintf(
		"$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version,
		memory,
		iterations,
		parallelism,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(hash),
	)
}

func verifyDemoOwnership(ctx context.Context, tx pgx.Tx) error {
	var existingIsDemo bool
	var existingDesignerID uuid.UUID
	err := tx.QueryRow(ctx, `
		SELECT is_demo, designer_id
		FROM workspaces
		WHERE id = $1
		FOR UPDATE
	`, DemoWorkspaceID).Scan(&existingIsDemo, &existingDesignerID)
	if err == nil {
		if !existingIsDemo {
			return fmt.Errorf("workspace %s exists and is not a demo workspace", DemoWorkspaceID)
		}
		if existingDesignerID != DemoDesignerID {
			return fmt.Errorf("demo workspace %s belongs to unexpected designer %s", DemoWorkspaceID, existingDesignerID)
		}
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("checking demo workspace ownership: %w", err)
	}

	var existingDemoLocked bool
	err = tx.QueryRow(ctx, `
		SELECT is_demo_locked
		FROM designers
		WHERE id = $1
		FOR UPDATE
	`, DemoDesignerID).Scan(&existingDemoLocked)
	if err == nil {
		if !existingDemoLocked {
			return fmt.Errorf("designer %s exists and is not demo-locked", DemoDesignerID)
		}
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("checking demo designer ownership: %w", err)
	}

	return nil
}

func clearDemoWorkspaceData(ctx context.Context, tx pgx.Tx) error {
	// Intentional demo-reset exception (contracts/http/v1/paths/demo.yaml):
	// clearing the isolated demo Workspace also wipes demo-scoped worker checkpoints
	// and processed-command rows so a 24h/manual reset leaves no stale agent state.
	if _, err := tx.Exec(ctx, `
		DELETE FROM agent_workflow.processed_commands
		WHERE run_id IN (SELECT id FROM agent_runs WHERE workspace_id = $1)
	`, DemoWorkspaceID); err != nil {
		return fmt.Errorf("clearing demo processed commands: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		DELETE FROM agent_workflow.workflow_checkpoints
		WHERE workspace_id = $1
	`, DemoWorkspaceID); err != nil {
		return fmt.Errorf("clearing demo workflow checkpoints: %w", err)
	}

	// Remove links before the Commission cascade deletes both the Projects'
	// version history and their uploads, whose foreign keys protect attached files.
	if _, err := tx.Exec(ctx, `
		DELETE FROM work_version_files f USING work_versions v, projects p
		WHERE f.work_version_id = v.id AND v.project_id = p.id AND p.workspace_id = $1
	`, DemoWorkspaceID); err != nil {
		return fmt.Errorf("clearing demo work version attachments: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		DELETE FROM final_delivery_files f USING final_deliveries d, projects p
		WHERE f.final_delivery_id = d.id AND d.project_id = p.id AND p.workspace_id = $1
	`, DemoWorkspaceID); err != nil {
		return fmt.Errorf("clearing demo final delivery attachments: %w", err)
	}

	// Clear demo Commissions (cascades to briefs, runs, clarifications, drafts, proposals, holds, agreements, projects).
	if _, err := tx.Exec(ctx, `DELETE FROM commissions WHERE workspace_id = $1`, DemoWorkspaceID); err != nil {
		return fmt.Errorf("clearing demo commissions: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM file_uploads WHERE workspace_id = $1`, DemoWorkspaceID); err != nil {
		return fmt.Errorf("clearing demo file uploads: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM services WHERE workspace_id = $1`, DemoWorkspaceID); err != nil {
		return fmt.Errorf("clearing demo services: %w", err)
	}
	return nil
}

func upsertDemoWorkspace(ctx context.Context, tx pgx.Tx, ref, resetAt time.Time) error {
	passwordHash := deterministicDemoPasswordHash()
	if _, err := tx.Exec(ctx, `
		INSERT INTO designers (id, email, password_hash, is_demo_locked, created_at, updated_at)
		VALUES ($1, $2, $3, TRUE, $4, $4)
		ON CONFLICT (id) DO NOTHING
	`, DemoDesignerID, DemoDesignerEmail, passwordHash, ref); err != nil {
		return fmt.Errorf("upserting demo designer: %w", err)
	}

	workingHours := `[
		{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"},
		{"dayOfWeek":"tuesday","startTime":"09:00","endTime":"17:00"},
		{"dayOfWeek":"wednesday","startTime":"09:00","endTime":"17:00"},
		{"dayOfWeek":"thursday","startTime":"09:00","endTime":"17:00"},
		{"dayOfWeek":"friday","startTime":"09:00","endTime":"17:00"}
	]`

	if _, err := tx.Exec(ctx, `
		INSERT INTO workspaces (
			id, designer_id, designer_slug, is_demo, currency, intake_open,
			time_zone, working_hours, calendar_exceptions, capacity_soft_limit,
			default_policy_included_revisions, default_policy_extra_revision_price,
			default_policy_terms, demo_last_reset_at, created_at, updated_at, demo_storage_generation
		)
		VALUES (
			$1, $2, $3, TRUE, $4, TRUE,
			$5, $6::jsonb, '[]'::jsonb, 2,
			2, 75000,
			'Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien.',
			$8, $7, $7, $9
		)
		ON CONFLICT (id) DO UPDATE
		SET designer_slug = EXCLUDED.designer_slug,
		    is_demo = TRUE,
		    currency = EXCLUDED.currency,
		    intake_open = TRUE,
		    time_zone = EXCLUDED.time_zone,
		    working_hours = EXCLUDED.working_hours,
		    calendar_exceptions = EXCLUDED.calendar_exceptions,
		    capacity_soft_limit = EXCLUDED.capacity_soft_limit,
		    default_policy_included_revisions = EXCLUDED.default_policy_included_revisions,
		    default_policy_extra_revision_price = EXCLUDED.default_policy_extra_revision_price,
		    default_policy_terms = EXCLUDED.default_policy_terms,
		    demo_last_reset_at = EXCLUDED.demo_last_reset_at,
		    demo_storage_generation = EXCLUDED.demo_storage_generation,
		    updated_at = EXCLUDED.updated_at
	`, DemoWorkspaceID, DemoDesignerID, DemoDesignerSlug, DemoCurrency, DemoTimeZone, workingHours, ref, resetAt, uuid.New()); err != nil {
		return fmt.Errorf("upserting demo workspace: %w", err)
	}

	return nil
}

func seedDemoServices(ctx context.Context, tx pgx.Tx) error {
	// Service 1: Ilustrasi Avatar Karakter (workspaceDefault policy)
	if _, err := tx.Exec(ctx, `
		INSERT INTO services (
			id, workspace_id, slug, title, description, intake_open,
			base_price, estimated_turnaround_days,
			commercial_usage_fee_type, commercial_usage_fee_amount,
			rush_fee_type, rush_fee_basis_points,
			policy_source, default_milestone_labels
		) VALUES (
			$1, $2, 'ilustrasi-avatar', 'Ilustrasi Avatar Karakter',
			'Ilustrasi setengah badan satu karakter bergaya editorial untuk avatar pribadi atau profil kreator.',
			TRUE, 350000, 5,
			'fixed', 200000,
			'percentage', 2000,
			'workspaceDefault', '["Sketsa","Pewarnaan","Penyerahan"]'::jsonb
		)
	`, DemoServiceAvatarID, DemoWorkspaceID); err != nil {
		return fmt.Errorf("seeding avatar service: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO service_add_ons (id, service_id, key, label, price, position)
		VALUES ($1, $2, 'latar-detail', 'Latar ilustrasi detail', 120000, 0)
	`, DemoAddOnAvatarBgID, DemoServiceAvatarID); err != nil {
		return fmt.Errorf("seeding avatar add-on: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO service_brief_questions (id, service_id, key, prompt, question_type, required, options, position)
		VALUES ($1, $2, 'tujuan-penggunaan', 'Apakah ilustrasi ini untuk penggunaan pribadi atau komersial?', 'single_choice', TRUE, '["Pribadi","Komersial"]'::jsonb, 0)
	`, DemoQuestionAvatarStyleID, DemoServiceAvatarID); err != nil {
		return fmt.Errorf("seeding avatar brief question: %w", err)
	}

	// Service 2: Ilustrasi Maskot Brand (serviceSpecific policy)
	if _, err := tx.Exec(ctx, `
		INSERT INTO services (
			id, workspace_id, slug, title, description, intake_open,
			base_price, estimated_turnaround_days,
			commercial_usage_fee_type, commercial_usage_fee_basis_points,
			rush_fee_type, rush_fee_basis_points,
			policy_source, policy_included_revisions, policy_extra_revision_price, policy_terms,
			default_milestone_labels
		) VALUES (
			$1, $2, 'ilustrasi-maskot', 'Ilustrasi Maskot Brand',
			'Perancangan maskot karakter orisinal untuk identitas kedai, UMKM, dan kampanye digital.',
			TRUE, 800000, 10,
			'percentage', 3000,
			'percentage', 2000,
			'serviceSpecific', 2, 150000,
			'Hak pakai komersial wajib dijelaskan ruang lingkup kanalnya sebelum Proposal dikirim. Berkas sumber berlapis tidak termasuk.',
			'["Konsep maskot","Sketsa","Pewarnaan","Penyerahan"]'::jsonb
		)
	`, DemoServiceMascotID, DemoWorkspaceID); err != nil {
		return fmt.Errorf("seeding mascot service: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO service_add_ons (id, service_id, key, label, price, position)
		VALUES ($1, $2, 'format-media-sosial', 'Format media sosial', 150000, 0)
	`, DemoAddOnMascotSocialID, DemoServiceMascotID); err != nil {
		return fmt.Errorf("seeding mascot add-on: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO service_brief_questions (id, service_id, key, prompt, question_type, required, options, position)
		VALUES ($1, $2, 'kanal-promosi', 'Di kanal apa saja maskot akan digunakan?', 'short_text', FALSE, NULL, 0)
	`, DemoQuestionMascotChannelID, DemoServiceMascotID); err != nil {
		return fmt.Errorf("seeding mascot brief question: %w", err)
	}

	// Service 3: Desain Poster & Key Visual Acara (workspaceDefault policy)
	if _, err := tx.Exec(ctx, `
		INSERT INTO services (
			id, workspace_id, slug, title, description, intake_open,
			base_price, estimated_turnaround_days,
			commercial_usage_fee_type, commercial_usage_fee_amount,
			rush_fee_type, rush_fee_amount,
			policy_source, default_milestone_labels
		) VALUES (
			$1, $2, 'poster-acara', 'Desain Poster & Key Visual Acara',
			'Poster utama dan key visual acara komunitas, pameran, atau peluncuran produk siap tayang.',
			TRUE, 1200000, 7,
			'fixed', 400000,
			'fixed', 250000,
			'workspaceDefault', '["Arahan visual","Tata letak","Finalisasi cetak"]'::jsonb
		)
	`, DemoServicePosterID, DemoWorkspaceID); err != nil {
		return fmt.Errorf("seeding poster service: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO service_add_ons (id, service_id, key, label, price, position)
		VALUES ($1, $2, 'adaptasi-cetak-a2', 'Adaptasi cetak ukuran A2 (CMYK)', 250000, 0)
	`, DemoAddOnPosterPrintID, DemoServicePosterID); err != nil {
		return fmt.Errorf("seeding poster add-on: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO service_brief_questions (id, service_id, key, prompt, question_type, required, options, position)
		VALUES ($1, $2, 'format-tayang', 'Format utama poster yang dibutuhkan?', 'single_choice', TRUE, '["Digital saja","Digital dan cetak"]'::jsonb, 0)
	`, DemoQuestionPosterSizeID, DemoServicePosterID); err != nil {
		return fmt.Errorf("seeding poster brief question: %w", err)
	}

	return nil
}

type seededProjectSpec struct {
	commissionID  uuid.UUID
	briefID       uuid.UUID
	runID         uuid.UUID
	proposalID    uuid.UUID
	holdID        uuid.UUID
	agreementID   uuid.UUID
	projectID     uuid.UUID
	serviceID     uuid.UUID
	serviceTitle  string
	clientName    string
	clientEmail   string
	briefDesc     string
	projectStatus string
	amount        int64
	usageRights   string
	scope         string
	deliverables  []string
	milestones    []string
	milestoneDone int
	startDate     time.Time
	deliveryDate  time.Time
}

func seedActiveProjects(ctx context.Context, tx pgx.Tx, refDate, ref time.Time) error {
	specs := []seededProjectSpec{
		{
			commissionID:  DemoProject1CommissionID,
			briefID:       DemoProject1BriefID,
			runID:         DemoProject1RunID,
			proposalID:    DemoProject1ProposalID,
			holdID:        DemoProject1HoldID,
			agreementID:   DemoProject1AgreementID,
			projectID:     DemoProject1ID,
			serviceID:     DemoServicePosterID,
			serviceTitle:  "Desain Poster & Key Visual Acara",
			clientName:    "Raka Pratama",
			clientEmail:   "raka.demo@example.com",
			briefDesc:     "Key visual festival musik kampus untuk publikasi Instagram dan cetak A3.",
			projectStatus: "In Progress",
			amount:        1600000,
			usageRights:   "Commercial",
			scope:         "Poster utama festival kampus versi digital dan siap cetak A3.",
			deliverables:  []string{"Poster digital 1080x1350", "PDF siap cetak A3 CMYK"},
			milestones:    []string{"Arahan visual", "Tata letak", "Finalisasi cetak"},
			milestoneDone: 1,
			startDate:     refDate.AddDate(0, 0, -2),
			deliveryDate:  refDate.AddDate(0, 0, 9),
		},
		{
			commissionID:  DemoProject2CommissionID,
			briefID:       DemoProject2BriefID,
			runID:         DemoProject2RunID,
			proposalID:    DemoProject2ProposalID,
			holdID:        DemoProject2HoldID,
			agreementID:   DemoProject2AgreementID,
			projectID:     DemoProject2ID,
			serviceID:     DemoServiceMascotID,
			serviceTitle:  "Ilustrasi Maskot Brand",
			clientName:    "Nadia Kusuma",
			clientEmail:   "nadia.demo@example.com",
			briefDesc:     "Maskot kucing oranye untuk kemasan stiker dan profil media sosial toko roti rumahan.",
			projectStatus: "To Do",
			amount:        1040000,
			usageRights:   "Commercial",
			scope:         "Ilustrasi maskot karakter kucing untuk profil media sosial dan stiker kemasan.",
			deliverables:  []string{"PNG maskot resolusi tinggi", "Versi latar transparan"},
			milestones:    []string{"Konsep maskot", "Sketsa", "Pewarnaan", "Penyerahan"},
			milestoneDone: 0,
			startDate:     refDate,
			deliveryDate:  refDate.AddDate(0, 0, 12),
		},
	}

	for idx, p := range specs {
		startStr := p.startDate.Format("2006-01-02")
		endStr := p.deliveryDate.Format("2006-01-02")
		termsJSON, err := json.Marshal(map[string]any{
			"amount":            p.amount,
			"currency":          DemoCurrency,
			"scope":             p.scope,
			"usageRights":       p.usageRights,
			"includedRevisions": 2,
			"deliverables":      p.deliverables,
			"milestoneLabels":   p.milestones,
			"terms":             "Sesuai ketentuan standar layanan demo.",
			"startDate":         startStr,
			"deliveryDate":      endStr,
		})
		if err != nil {
			return fmt.Errorf("marshaling project %d terms: %w", idx+1, err)
		}

		sentAt := ref.Add(-48 * time.Hour)
		expiresAt := sentAt.Add(72 * time.Hour)
		acceptedAt := ref.Add(-36 * time.Hour)

		if _, err := tx.Exec(ctx, `
			INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status, created_at, updated_at)
			VALUES ($1, $2, $3, $4, 'Agreed', $5, $6)
		`, p.commissionID, DemoWorkspaceID, p.serviceID, p.serviceTitle, sentAt, acceptedAt); err != nil {
			return fmt.Errorf("seeding project %d commission: %w", idx+1, err)
		}

		if _, err := tx.Exec(ctx, `
			INSERT INTO briefs (id, commission_id, version, client_name, client_email, description, preferred_deadline, submitted_at)
			VALUES ($1, $2, 1, $3, $4, $5, $6, $7)
		`, p.briefID, p.commissionID, p.clientName, p.clientEmail, p.briefDesc, endStr, sentAt); err != nil {
			return fmt.Errorf("seeding project %d brief: %w", idx+1, err)
		}

		if _, err := tx.Exec(ctx, `
			INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status, created_at, updated_at)
			VALUES ($1, $2, $3, 1, 'Completed', $4, $4)
		`, p.runID, p.commissionID, DemoWorkspaceID, sentAt); err != nil {
			return fmt.Errorf("seeding project %d agent run: %w", idx+1, err)
		}

		if _, err := tx.Exec(ctx, `
			INSERT INTO proposal_versions (id, commission_id, version, status, terms, sent_at, expires_at)
			VALUES ($1, $2, 1, 'Accepted', $3::jsonb, $4, $5)
		`, p.proposalID, p.commissionID, termsJSON, sentAt, expiresAt); err != nil {
			return fmt.Errorf("seeding project %d proposal: %w", idx+1, err)
		}

		if _, err := tx.Exec(ctx, `
			INSERT INTO holds (id, commission_id, workspace_id, proposal_version_id, status, start_date, delivery_date, expires_at, created_at, updated_at)
			VALUES ($1, $2, $3, $4, 'Locked', $5, $6, $7, $8, $9)
		`, p.holdID, p.commissionID, DemoWorkspaceID, p.proposalID, startStr, endStr, expiresAt, sentAt, acceptedAt); err != nil {
			return fmt.Errorf("seeding project %d hold: %w", idx+1, err)
		}

		if _, err := tx.Exec(ctx, `
			INSERT INTO agreements (id, commission_id, proposal_version_id, terms, accepted_at)
			VALUES ($1, $2, $3, $4::jsonb, $5)
		`, p.agreementID, p.commissionID, p.proposalID, termsJSON, acceptedAt); err != nil {
			return fmt.Errorf("seeding project %d agreement: %w", idx+1, err)
		}

		if _, err := tx.Exec(ctx, `
			INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms, start_date, delivery_date, used_revisions, created_at, updated_at)
			VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, 0, $9, $9)
		`, p.projectID, p.commissionID, DemoWorkspaceID, p.agreementID, p.projectStatus, termsJSON, startStr, endStr, acceptedAt); err != nil {
			return fmt.Errorf("seeding project %d: %w", idx+1, err)
		}

		for pos, label := range p.milestones {
			msStatus := "Pending"
			if pos < p.milestoneDone {
				msStatus = "Done"
			} else if pos == p.milestoneDone && p.projectStatus == "In Progress" {
				msStatus = "In Progress"
			}
			msID := uuid.NewSHA1(uuid.NameSpaceOID, []byte(fmt.Sprintf("beresin-demo-milestone-%s-%d", p.projectID.String(), pos)))
			if _, err := tx.Exec(ctx, `
				INSERT INTO milestones (id, project_id, label, status, position, created_at, updated_at)
				VALUES ($1, $2, $3, $4, $5, $6, $6)
			`, msID, p.projectID, label, msStatus, pos, acceptedAt); err != nil {
				return fmt.Errorf("seeding project %d milestone %d: %w", idx+1, pos, err)
			}
		}
	}

	return nil
}

// addWorkingDays advances start by workingDays Mon-Fri business days (matching the demo Workspace Working Hours).
func addWorkingDays(start time.Time, workingDays int) time.Time {
	d := start
	remaining := workingDays
	for remaining > 0 {
		d = d.AddDate(0, 0, 1)
		wd := d.Weekday()
		if wd != time.Saturday && wd != time.Sunday {
			remaining--
		}
	}
	return d
}

func seedClearRequest(ctx context.Context, tx pgx.Tx, refDate, ref time.Time) error {
	submittedAt := ref.Add(-4 * time.Hour)
	refDateStr := refDate.Format("2006-01-02")
	projectedDelivery := addWorkingDays(refDate, 5).Format("2006-01-02")
	// Schedule the proposed window after both active demo Projects (refDate+13..+5 working days) so there is zero overlap.
	proposedStartDate := refDate.AddDate(0, 0, 13)
	proposedStart := proposedStartDate.Format("2006-01-02")
	proposedDelivery := addWorkingDays(proposedStartDate, 5).Format("2006-01-02")
	preferredDeadline := proposedDelivery

	if _, err := tx.Exec(ctx, `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status, created_at, updated_at)
		VALUES ($1, $2, $3, 'Ilustrasi Avatar Karakter', 'Open', $4, $4)
	`, DemoClearCommissionID, DemoWorkspaceID, DemoServiceAvatarID, submittedAt); err != nil {
		return fmt.Errorf("seeding clear commission: %w", err)
	}

	answers := `[{"questionKey":"tujuan-penggunaan","prompt":"Apakah ilustrasi ini untuk penggunaan pribadi atau komersial?","type":"single_choice","value":"Pribadi"}]`
	if _, err := tx.Exec(ctx, `
		INSERT INTO briefs (
			id, commission_id, version, client_name, client_email, description,
			preferred_deadline, budget_amount, budget_currency, answers, submitted_at
		) VALUES (
			$1, $2, 1, 'Dina Maharani', 'dina.demo@example.com',
			'Ilustrasi setengah badan satu karakter bergaya kasual dengan latar warna polos untuk avatar pribadi.',
			$3, 400000, 'IDR', $4::jsonb, $5
		)
	`, DemoClearBriefID, DemoClearCommissionID, preferredDeadline, answers, submittedAt); err != nil {
		return fmt.Errorf("seeding clear brief: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status, created_at, updated_at)
		VALUES ($1, $2, $3, 1, 'Completed', $4, $4)
	`, DemoClearRunID, DemoClearCommissionID, DemoWorkspaceID, submittedAt); err != nil {
		return fmt.Errorf("seeding clear agent run: %w", err)
	}

	toolCalls := []struct {
		id         uuid.UUID
		seq        int
		name       string
		durationMs int
		inputKind  string
		outputJSON string
	}{
		{DemoClearToolCall1ID, 1, "ReadBrief", 14, "BriefRevision", `{"kind":"BriefMetadata","recordCount":1}`},
		{DemoClearToolCall2ID, 2, "CalculateQuote", 8, "QuoteInputs", `{"kind":"QuoteBreakdown"}`},
		{DemoClearToolCall3ID, 3, "CheckCapacity", 11, "ScheduleWindow", `{"kind":"OverlappingCommitments","recordCount":0}`},
	}
	for _, tc := range toolCalls {
		if _, err := tx.Exec(ctx, `
			INSERT INTO agent_tool_calls (id, run_id, sequence, tool_name, status, duration_ms, input_summary, output_summary, warning_codes, recorded_at)
			VALUES ($1, $2, $3, $4, 'Succeeded', $5, $6::jsonb, $7::jsonb, '[]'::jsonb, $8)
		`, tc.id, DemoClearRunID, tc.seq, tc.name, tc.durationMs, fmt.Sprintf(`{"kind":%q}`, tc.inputKind), tc.outputJSON, submittedAt); err != nil {
			return fmt.Errorf("seeding clear tool call %d: %w", tc.seq, err)
		}
	}

	draftTerms, err := json.Marshal(map[string]any{
		"amount":             350000,
		"currency":           DemoCurrency,
		"scope":              "Ilustrasi setengah badan satu karakter dengan latar warna polos.",
		"usageRights":        "Personal",
		"usageRightsTerms":   "Untuk avatar pribadi, tanpa penggunaan komersial.",
		"includedRevisions":  2,
		"extraRevisionPrice": 75000,
		"deliverables":       []string{"Satu PNG 2048 x 2048 piksel"},
		"milestoneLabels":    []string{"Sketsa", "Pewarnaan", "Penyerahan"},
		"terms":              "Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien.",
		"startDate":          proposedStart,
		"deliveryDate":       preferredDeadline,
	})
	if err != nil {
		return fmt.Errorf("marshaling clear draft terms: %w", err)
	}

	aiSnapshot, err := json.Marshal(map[string]any{
		"runId": DemoClearRunID.String(),
		"recommendation": map[string]any{
			"summary": "Ilustrasi satu karakter untuk avatar pribadi. Target klien sesuai estimasi pengerjaan tanpa bentrok jadwal.",
			"scope": map[string]any{
				"description":  "Ilustrasi setengah badan satu karakter dengan latar warna polos.",
				"deliverables": []string{"Satu PNG 2048 x 2048 piksel"},
				"exclusions":   []string{"Berkas sumber berlapis"},
			},
			"usageRights": map[string]any{
				"kind":  "Personal",
				"terms": "Untuk avatar pribadi, tanpa penggunaan komersial.",
			},
			"revisions": map[string]any{
				"includedRevisions":  2,
				"extraRevisionPrice": 75000,
			},
			"milestoneLabels": []string{"Sketsa", "Pewarnaan", "Penyerahan"},
		},
		"quote": map[string]any{
			"currency":          DemoCurrency,
			"baseAmount":        350000,
			"addOns":            []any{},
			"usageRightsAmount": 0,
			"rushFeeAmount":     0,
			"totalAmount":       350000,
		},
		"schedule": map[string]any{
			"referenceDate":                refDateStr,
			"preferredDeadline":            preferredDeadline,
			"turnaroundWorkingDays":        5,
			"projectedDeliveryDate":        projectedDelivery,
			"earliestFeasibleDeliveryDate": projectedDelivery,
			"proposedStartDate":            proposedStart,
			"proposedDeliveryDate":         proposedDelivery,
			"capacity": map[string]any{
				"overlappingCommitments": []any{},
				"softLimit":              2,
				"exceedsSoftLimit":       false,
			},
		},
		"unknowns": []any{},
		"warnings": []any{},
	})
	if err != nil {
		return fmt.Errorf("marshaling clear ai snapshot: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO drafts (commission_id, revision, terms, validity_hours, ai_snapshot, ai_snapshot_run_id, created_at, updated_at)
		VALUES ($1, 1, $2::jsonb, 72, $3::jsonb, $4, $5, $5)
	`, DemoClearCommissionID, draftTerms, aiSnapshot, DemoClearRunID, submittedAt); err != nil {
		return fmt.Errorf("seeding clear draft: %w", err)
	}

	return nil
}

func seedAmbiguousRequest(ctx context.Context, tx pgx.Tx, refDate, ref time.Time) error {
	submittedAt := ref.Add(-2 * time.Hour)
	// Falls within both active Projects (refDate-2..refDate+9 and refDate..refDate+12) and beats 10-day turnaround.
	overlappingDeadline := refDate.AddDate(0, 0, 7).Format("2006-01-02")

	if _, err := tx.Exec(ctx, `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status, created_at, updated_at)
		VALUES ($1, $2, $3, 'Ilustrasi Maskot Brand', 'Open', $4, $4)
	`, DemoAmbiguousCommissionID, DemoWorkspaceID, DemoServiceMascotID, submittedAt); err != nil {
		return fmt.Errorf("seeding ambiguous commission: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO briefs (
			id, commission_id, version, client_name, client_email, description,
			preferred_deadline, budget_amount, budget_currency, answers, submitted_at
		) VALUES (
			$1, $2, 1, 'Bagas Wijaya', 'bagas.demo@example.com',
			'Butuh ilustrasi maskot karakter untuk pembukaan kedai kopi minggu depan. Belum pasti apakah juga akan dipakai di iklan berbayar atau kemasan cetak.',
			$3, 1000000, 'IDR', '[]'::jsonb, $4
		)
	`, DemoAmbiguousBriefID, DemoAmbiguousCommissionID, overlappingDeadline, submittedAt); err != nil {
		return fmt.Errorf("seeding ambiguous brief: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status, created_at, updated_at)
		VALUES ($1, $2, $3, 1, 'WaitingClarification', $4, $4)
	`, DemoAmbiguousRunID, DemoAmbiguousCommissionID, DemoWorkspaceID, submittedAt); err != nil {
		return fmt.Errorf("seeding ambiguous agent run: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO agent_tool_calls (id, run_id, sequence, tool_name, status, duration_ms, input_summary, output_summary, warning_codes, recorded_at)
		VALUES
			($1, $2, 1, 'ReadBrief', 'Succeeded', 16, '{"kind":"BriefRevision"}'::jsonb, '{"kind":"BriefMetadata","recordCount":1}'::jsonb, '["BriefGap"]'::jsonb, $4),
			($3, $2, 2, 'CheckCapacity', 'Succeeded', 12, '{"kind":"ScheduleWindow"}'::jsonb, '{"kind":"OverlappingCommitments","recordCount":2}'::jsonb, '["RushDeadline"]'::jsonb, $4)
	`, DemoAmbiguousToolCall1ID, DemoAmbiguousRunID, DemoAmbiguousToolCall2ID, submittedAt); err != nil {
		return fmt.Errorf("seeding ambiguous tool calls: %w", err)
	}

	questions, err := json.Marshal([]map[string]any{
		{
			"questionId": DemoAmbiguousQuestionID.String(),
			"topic":      "UsageRights",
			"question":   "Apakah ilustrasi maskot ini untuk penggunaan pribadi atau promosi bisnis? Jika komersial, apakah mencakup iklan berbayar atau kemasan cetak?",
		},
	})
	if err != nil {
		return fmt.Errorf("marshaling ambiguous clarification questions: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO clarifications (id, commission_id, run_id, status, questions, reply_revision, asked_at)
		VALUES ($1, $2, $3, 'Pending', $4::jsonb, 0, $5)
	`, DemoAmbiguousClarificationID, DemoAmbiguousCommissionID, DemoAmbiguousRunID, questions, submittedAt); err != nil {
		return fmt.Errorf("seeding ambiguous clarification: %w", err)
	}

	checkpointState, err := json.Marshal(map[string]any{
		"briefVersion":     1,
		"clarificationId":  DemoAmbiguousClarificationID.String(),
		"language":         "id",
		"questions":        json.RawMessage(questions),
		"startedCommandId": DemoAmbiguousRunID.String(),
	})
	if err != nil {
		return fmt.Errorf("marshaling ambiguous workflow checkpoint: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO agent_workflow.workflow_checkpoints (run_id, commission_id, workspace_id, status, state, updated_at)
		VALUES ($1, $2, $3, 'WaitingClarification', $4::jsonb, $5)
	`, DemoAmbiguousRunID, DemoAmbiguousCommissionID, DemoWorkspaceID, checkpointState, submittedAt); err != nil {
		return fmt.Errorf("seeding ambiguous workflow checkpoint: %w", err)
	}

	return nil
}
