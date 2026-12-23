package commission

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

var ErrSubmissionKeyConflict = errors.New("Brief submission key already used for a different request")

type submissionKey struct {
	id   uuid.UUID
	hash [sha256.Size]byte
}

func newSubmissionKey(id uuid.UUID, slugs ServiceSlugs, in BriefSubmission) (submissionKey, error) {
	if id == uuid.Nil {
		return submissionKey{}, nil
	}
	// Keep the fingerprint encoding stable for retries of accepted v1 requests.
	payload, err := json.Marshal(struct {
		Service ServiceSlugs
		Brief   BriefSubmission
	}{slugs, in})
	if err != nil {
		return submissionKey{}, fmt.Errorf("encoding Brief for retry: %w", err)
	}
	return submissionKey{id: id, hash: sha256.Sum256(payload)}, nil
}

func (k submissionKey) receipt(ctx context.Context, q queryRower) (uuid.UUID, error) {
	if k.id == uuid.Nil {
		return uuid.Nil, nil
	}
	var id uuid.UUID
	var hash []byte
	err := q.QueryRow(ctx, `
		SELECT commission_id, request_hash FROM public.brief_submission_keys WHERE idempotency_key = $1
	`, k.id).Scan(&id, &hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, nil
	}
	if err != nil {
		return uuid.Nil, fmt.Errorf("reading Brief receipt: %w", err)
	}
	if subtle.ConstantTimeCompare(hash, k.hash[:]) != 1 {
		return uuid.Nil, ErrSubmissionKeyConflict
	}
	return id, nil
}

// reserve waits for any concurrent submission using this key to commit or roll back.
// A conflict returns the existing receipt and leaves the new attempt uncommitted.
func (k submissionKey) reserve(ctx context.Context, tx pgx.Tx, id uuid.UUID) (uuid.UUID, error) {
	if k.id == uuid.Nil {
		return uuid.Nil, nil
	}
	tag, err := tx.Exec(ctx, `
		INSERT INTO public.brief_submission_keys (idempotency_key, commission_id, request_hash)
		VALUES ($1, $2, $3) ON CONFLICT (idempotency_key) DO NOTHING
	`, k.id, id, k.hash[:])
	if err != nil {
		return uuid.Nil, fmt.Errorf("reserving Brief submission key: %w", err)
	}
	if tag.RowsAffected() == 1 {
		return uuid.Nil, nil
	}
	existing, err := k.receipt(ctx, tx)
	if existing == uuid.Nil && err == nil {
		return uuid.Nil, errors.New("Brief receipt disappeared during submission; retry")
	}
	return existing, err
}
