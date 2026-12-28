package boundaries

import (
	"context"
	"sync"
	"time"

	"github.com/google/uuid"
)

// MagicLinkEmail represents a minimal transactional Guest Client verification email.
type MagicLinkEmail struct {
	To           string
	CommissionID uuid.UUID
	Token        string
	VerifyURL    string
	ExpiresAt    time.Time
}

// EmailSender defines the outbound transactional email boundary (Mailpit locally, Resend in production).
type EmailSender interface {
	SendMagicLink(ctx context.Context, msg MagicLinkEmail) error
}

// AccountVerificationEmail is a transactional message to verify an Account email address.
type AccountVerificationEmail struct {
	To        string
	VerifyURL string
	ExpiresAt time.Time
}

// AccountEmailSender sends Account verification through a transactional provider.
type AccountEmailSender interface {
	SendAccountVerification(ctx context.Context, msg AccountVerificationEmail) error
}

// StubEmailSender records outgoing verification emails in memory for tests.
type StubEmailSender struct {
	mu                   sync.Mutex
	sent                 []MagicLinkEmail
	accountVerifications []AccountVerificationEmail
}

// NewStubEmailSender returns an empty in-memory email sender stub.
func NewStubEmailSender() *StubEmailSender {
	return &StubEmailSender{}
}

// SendMagicLink captures the outgoing email.
func (s *StubEmailSender) SendMagicLink(_ context.Context, msg MagicLinkEmail) error {
	s.mu.Lock()
	defer s.mu.Unlock()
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

// SendAccountVerification captures the outbound Account email.
func (s *StubEmailSender) SendAccountVerification(_ context.Context, msg AccountVerificationEmail) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.accountVerifications = append(s.accountVerifications, msg)
	return nil
}

// AccountVerifications returns a copy of the captured Account verification emails.
func (s *StubEmailSender) AccountVerifications() []AccountVerificationEmail {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]AccountVerificationEmail(nil), s.accountVerifications...)
}
