package boundaries

import (
	"context"
	"sync"
	"time"
)

// MagicLinkEmail represents a minimal transactional Guest Client verification email.
type MagicLinkEmail struct {
	To           string
	CommissionID string
	Token        string
	VerifyURL    string
	ExpiresAt    time.Time
}

// EmailSender defines the outbound transactional email boundary (Mailpit locally, Resend in production).
type EmailSender interface {
	SendMagicLink(ctx context.Context, msg MagicLinkEmail) error
}

// StubEmailSender records outgoing magic-link emails in memory for tests and local runs.
type StubEmailSender struct {
	mu   sync.Mutex
	sent []MagicLinkEmail
	err  error
}

// NewStubEmailSender returns an empty in-memory email sender stub.
func NewStubEmailSender() *StubEmailSender {
	return &StubEmailSender{}
}

// SetError injects an error returned by subsequent SendMagicLink calls.
func (s *StubEmailSender) SetError(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.err = err
}

// SendMagicLink captures the outgoing email unless an error was injected.
func (s *StubEmailSender) SendMagicLink(_ context.Context, msg MagicLinkEmail) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	s.sent = append(s.sent, msg)
	return nil
}

// Sent returns a defensive copy of all captured magic-link emails.
func (s *StubEmailSender) Sent() []MagicLinkEmail {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]MagicLinkEmail, len(s.sent))
	copy(out, s.sent)
	return out
}
