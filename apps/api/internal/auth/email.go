package auth

import (
	"net/mail"
	"strings"
)

// IsValidEmail reports whether the input is a bare email address.
func IsValidEmail(raw string) bool {
	if raw == "" || strings.TrimSpace(raw) != raw {
		return false
	}
	parsed, err := mail.ParseAddress(raw)
	if err != nil || parsed.Address != raw {
		return false
	}
	local, domain, ok := strings.Cut(parsed.Address, "@")
	return ok && local != "" && strings.Contains(domain, ".") && !strings.HasPrefix(domain, ".") && !strings.HasSuffix(domain, ".")
}
