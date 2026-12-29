package boundaries

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/mail"
	"net/smtp"
	"net/url"
)

type EmailConfig struct {
	From         string
	SMTPAddr     string
	SMTPUser     string
	SMTPPassword string
	ResendAPIKey string
	LogLinks     bool
}

// NewEmailSender selects an SMTP or Resend adapter, or an explicitly enabled local log sender.
func NewEmailSender(cfg EmailConfig, webBaseURL string, logger *slog.Logger) (EmailSender, error) {
	if cfg.From == "" && cfg.SMTPAddr == "" && cfg.ResendAPIKey == "" && !cfg.LogLinks {
		return nil, nil
	}
	if cfg.LogLinks && (cfg.SMTPAddr != "" || cfg.ResendAPIKey != "") {
		return nil, errors.New("EMAIL_LOG_LINKS cannot be combined with a delivery provider")
	}
	if cfg.SMTPAddr != "" && cfg.ResendAPIKey != "" {
		return nil, errors.New("configure either SMTP or Resend")
	}
	if cfg.LogLinks {
		origin, err := url.Parse(webBaseURL)
		if err != nil || !isLoopback(origin.Hostname()) {
			return nil, errors.New("EMAIL_LOG_LINKS requires a loopback WEB_BASE_URL")
		}
		return logEmailSender{logger: logger}, nil
	}

	from, err := mail.ParseAddress(cfg.From)
	if err != nil {
		return nil, errors.New("EMAIL_FROM must be a valid sender address")
	}
	if cfg.ResendAPIKey != "" {
		sender := from.Address
		if from.Name != "" {
			sender = from.String()
		}
		return resendEmailSender{from: sender, key: cfg.ResendAPIKey}, nil
	}
	host, port, err := net.SplitHostPort(cfg.SMTPAddr)
	if err != nil || host == "" || port == "" {
		return nil, errors.New("SMTP_ADDR must be a host and port")
	}
	if (cfg.SMTPUser == "") != (cfg.SMTPPassword == "") {
		return nil, errors.New("SMTP_USER and SMTP_PASSWORD must be set together")
	}
	return smtpEmailSender{cfg: cfg, from: *from, host: host, implicitTLS: port == "465"}, nil
}

type logEmailSender struct{ logger *slog.Logger }

func (s logEmailSender) SendMagicLink(ctx context.Context, msg MagicLinkEmail) error {
	s.logger.InfoContext(ctx, "local Guest Client verification link", "commission_id", msg.CommissionID, "url", msg.VerifyURL)
	return nil
}

func verificationText(msg MagicLinkEmail) string {
	return "Buka tautan ini untuk verifikasi dan mengakses komisi Anda. Tautan berlaku 15 menit dan hanya dapat digunakan sekali.\r\n\r\n" +
		msg.VerifyURL + "\r\n"
}

const (
	guestVerificationSubject    = "Verifikasi akses komisi Beresin"
	accountVerificationSubject  = "Verifikasi email akun Beresin"
	accountPasswordResetSubject = "Atur ulang kata sandi akun Beresin"
)

func accountVerificationText(msg AccountVerificationEmail) string {
	return "Buka tautan ini untuk memverifikasi email akun Beresin Anda. Tautan berlaku 24 jam dan hanya dapat digunakan sekali.\r\n\r\n" +
		msg.VerifyURL + "\r\n"
}

func accountPasswordResetText(msg AccountPasswordResetEmail) string {
	return "Buka tautan ini untuk mengatur ulang kata sandi akun Beresin Anda. Tautan berlaku 30 menit dan hanya dapat digunakan sekali.\r\n\r\n" +
		msg.ResetURL + "\r\n"
}

type resendEmailSender struct {
	from string
	key  string
}

func (s resendEmailSender) SendMagicLink(ctx context.Context, msg MagicLinkEmail) error {
	return s.send(ctx, msg.To, guestVerificationSubject, verificationText(msg))
}

func (s resendEmailSender) SendAccountVerification(ctx context.Context, msg AccountVerificationEmail) error {
	return s.send(ctx, msg.To, accountVerificationSubject, accountVerificationText(msg))
}

func (s resendEmailSender) SendAccountPasswordReset(ctx context.Context, msg AccountPasswordResetEmail) error {
	return s.send(ctx, msg.To, accountPasswordResetSubject, accountPasswordResetText(msg))
}

func (s resendEmailSender) send(ctx context.Context, to, subject, text string) error {
	body, err := json.Marshal(struct {
		From    string   `json:"from"`
		To      []string `json:"to"`
		Subject string   `json:"subject"`
		Text    string   `json:"text"`
	}{
		From: s.from, To: []string{to}, Subject: subject, Text: text,
	})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.resend.com/emails", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+s.key)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return fmt.Errorf("sending through Resend returned HTTP %d", resp.StatusCode)
	}
	return nil
}

type smtpEmailSender struct {
	cfg         EmailConfig
	from        mail.Address
	host        string
	implicitTLS bool
}

func (s smtpEmailSender) SendMagicLink(ctx context.Context, msg MagicLinkEmail) error {
	return s.send(ctx, msg.To, guestVerificationSubject, verificationText(msg))
}

func (s smtpEmailSender) SendAccountVerification(ctx context.Context, msg AccountVerificationEmail) error {
	return s.send(ctx, msg.To, accountVerificationSubject, accountVerificationText(msg))
}

func (s smtpEmailSender) SendAccountPasswordReset(ctx context.Context, msg AccountPasswordResetEmail) error {
	return s.send(ctx, msg.To, accountPasswordResetSubject, accountPasswordResetText(msg))
}

func (s smtpEmailSender) send(ctx context.Context, to, subject, text string) error {
	recipient, err := mail.ParseAddress(to)
	if err != nil || recipient.Address != to {
		return errors.New("invalid verification recipient")
	}
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", s.cfg.SMTPAddr)
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	tlsConfig := &tls.Config{ServerName: s.host, MinVersion: tls.VersionTLS12}
	smtpConn := conn
	if s.implicitTLS {
		smtpConn = tls.Client(conn, tlsConfig)
	}
	client, err := smtp.NewClient(smtpConn, s.host)
	if err != nil {
		return err
	}
	defer func() { _ = client.Close() }()

	if !s.implicitTLS {
		if offersTLS, _ := client.Extension("STARTTLS"); offersTLS {
			if err := client.StartTLS(tlsConfig); err != nil {
				return err
			}
		} else if s.cfg.SMTPUser != "" || !isLoopback(s.host) {
			return errors.New("SMTP requires TLS outside unauthenticated loopback connections")
		}
	}
	if s.cfg.SMTPUser != "" {
		if err := client.Auth(smtp.PlainAuth("", s.cfg.SMTPUser, s.cfg.SMTPPassword, s.host)); err != nil {
			return err
		}
	}
	if err := client.Mail(s.from.Address); err != nil {
		return err
	}
	if err := client.Rcpt(recipient.Address); err != nil {
		return err
	}
	data, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := fmt.Fprintf(data,
		"From: %s\r\nTo: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s",
		s.from.String(), recipient.String(), subject, text); err != nil {
		return err
	}
	return data.Close()
}

func isLoopback(host string) bool {
	ip := net.ParseIP(host)
	return host == "localhost" || (ip != nil && ip.IsLoopback())
}
