package commission

const fileJSON = `jsonb_build_object('id', f.id, 'fileName', f.file_name, 'contentType', f.content_type, 'sizeBytes', f.size_bytes)`

const commentJSON = `jsonb_build_object('id', wc.id, 'authorRole', wc.author_role, 'body', wc.body, 'createdAt', wc.created_at)`

const reviewJSON = `jsonb_strip_nulls(jsonb_build_object(
	'id', r.id, 'workVersionId', r.work_version_id, 'status', r.status,
	'requestedAt', r.requested_at, 'decidedAt', r.decided_at, 'decisionNote', r.decision_note))`

const changeOfferJSON = `jsonb_strip_nulls(jsonb_build_object(
	'id', o.id, 'status', o.status, 'proposedTerms', o.proposed_terms, 'sentAt', o.sent_at, 'decidedAt', o.decided_at))`

const privateProjectFileSQL = `f.project_id = p.id AND f.workspace_id = p.workspace_id
	AND f.scope = 'project_file' AND f.status = 'Claimed' AND NOT f.is_public`

const workVersionJSON = `jsonb_strip_nulls(jsonb_build_object(
	'id', v.id, 'versionNumber', v.version_number, 'createdAt', v.created_at, 'note', v.note,
	'files', COALESCE((
		SELECT jsonb_agg(` + fileJSON + ` ORDER BY vf.position)
		FROM work_version_files vf JOIN file_uploads f ON f.id = vf.file_id
		WHERE vf.work_version_id = v.id AND ` + privateProjectFileSQL + `
	), '[]'::jsonb),
	'comments', COALESCE((
		SELECT jsonb_agg(` + commentJSON + ` ORDER BY wc.created_at, wc.id)
		FROM work_version_comments wc WHERE wc.work_version_id = v.id
	), '[]'::jsonb),
	'reviews', COALESCE((
		SELECT jsonb_agg(` + reviewJSON + ` ORDER BY r.requested_at, r.id)
		FROM reviews r WHERE r.work_version_id = v.id
	), '[]'::jsonb)
))`

const projectJSON = `jsonb_strip_nulls(jsonb_build_object(
	'id', p.id, 'commissionId', p.commission_id, 'status', p.status, 'currentTerms', p.current_terms,
	'usedRevisions', p.used_revisions,
	'revisionLimitReached', COALESCE(p.used_revisions >= (p.current_terms->>'includedRevisions')::numeric, FALSE),
	'milestones', COALESCE((
		SELECT jsonb_agg(jsonb_build_object('id', m.id, 'label', m.label, 'status', m.status) ORDER BY m.position)
		FROM milestones m WHERE m.project_id = p.id
	), '[]'::jsonb),
	'workVersions', COALESCE((
		SELECT jsonb_agg(` + workVersionJSON + ` ORDER BY v.version_number)
		FROM work_versions v WHERE v.project_id = p.id
	), '[]'::jsonb),
	'changeOffers', COALESCE((
		SELECT jsonb_agg(` + changeOfferJSON + ` ORDER BY o.sent_at, o.id)
		FROM change_offers o WHERE o.project_id = p.id
	), '[]'::jsonb),
	'finalDelivery', (
		SELECT jsonb_build_object(
			'id', d.id, 'status', d.status, 'note', d.note, 'submittedAt', d.submitted_at,
			'acceptedAt', d.accepted_at, 'files', (
				SELECT jsonb_agg(` + fileJSON + ` ORDER BY df.position)
				FROM final_delivery_files df JOIN file_uploads f ON f.id = df.file_id
				WHERE df.final_delivery_id = d.id AND ` + privateProjectFileSQL + `
			)
		)
		FROM final_deliveries d WHERE d.project_id = p.id ORDER BY d.submitted_at DESC, d.id DESC LIMIT 1
	)
))`
