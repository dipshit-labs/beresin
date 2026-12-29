package config

import (
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"strings"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/db"
)

// Config holds runtime settings for the Beresin API binary.
type Config struct {
	DemoAutoReset           bool
	DemoVerificationByEmail bool
	DemoOperatorToken       string
	DatabaseURL             string
	Addr                    string
	InternalWorker          InternalWorker
	MigrationsDir           string
	AllowedOrigins          []string
	TrustedProxies          []netip.Prefix
	Storage                 boundaries.S3Config
	PrivateBucket           string
	WebBaseURL              string
	Email                   boundaries.EmailConfig
}

// InternalWorker configures the separate HTTPS listener for the worker API.
// With all values unset, the listener is disabled.
type InternalWorker struct {
	Addr       string
	Deployment string
	CertFile   string
	KeyFile    string
	Credential string
}

// Load reads runtime configuration from environment variables with local defaults.
func Load() (Config, error) {
	addr := os.Getenv("API_ADDR")
	if addr == "" {
		addr = ":8080"
	}

	migrationsDir, err := db.DefaultMigrationsDir()
	if err != nil {
		// Only fail eagerly if MIGRATIONS_DIR was explicitly configured to an invalid path.
		if os.Getenv("MIGRATIONS_DIR") != "" {
			return Config{}, err
		}
	}

	allowedOrigins, err := parseAllowedOrigins(os.Getenv("ALLOWED_ORIGINS"))
	if err != nil {
		return Config{}, err
	}

	trustedProxies, err := parseTrustedProxies(os.Getenv("TRUSTED_PROXIES"))
	if err != nil {
		return Config{}, err
	}

	webBaseURL, err := parseWebBaseURL(os.Getenv("WEB_BASE_URL"))
	if err != nil {
		return Config{}, err
	}
	demoAutoReset, err := parseDemoAutoReset(os.Getenv("DEMO_AUTO_RESET"))
	if err != nil {
		return Config{}, err
	}
	return Config{
		DemoAutoReset:           demoAutoReset,
		DemoVerificationByEmail: os.Getenv("DEMO_VERIFICATION_BY_EMAIL") == "true",
		DemoOperatorToken:       os.Getenv("DEMO_OPERATOR_TOKEN"),
		DatabaseURL:             os.Getenv("DATABASE_URL"),
		Addr:                    addr,
		InternalWorker: InternalWorker{
			Addr: os.Getenv("INTERNAL_API_ADDR"), Deployment: os.Getenv("INTERNAL_API_DEPLOYMENT"),
			CertFile: os.Getenv("INTERNAL_API_TLS_CERT_FILE"), KeyFile: os.Getenv("INTERNAL_API_TLS_KEY_FILE"),
			Credential: os.Getenv("INTERNAL_API_WORKER_TOKEN"),
		},
		MigrationsDir:  migrationsDir,
		AllowedOrigins: allowedOrigins,
		TrustedProxies: trustedProxies,
		PrivateBucket:  strings.TrimSpace(os.Getenv("STORAGE_PRIVATE_BUCKET")),
		WebBaseURL:     webBaseURL,
		Email: boundaries.EmailConfig{
			From: os.Getenv("EMAIL_FROM"), SMTPAddr: os.Getenv("SMTP_ADDR"),
			SMTPUser: os.Getenv("SMTP_USER"), SMTPPassword: os.Getenv("SMTP_PASSWORD"),
			ResendAPIKey: os.Getenv("RESEND_API_KEY"), LogLinks: os.Getenv("EMAIL_LOG_LINKS") == "true",
		},
		Storage: boundaries.S3Config{
			Endpoint:        os.Getenv("STORAGE_ENDPOINT"),
			Region:          os.Getenv("STORAGE_REGION"),
			Bucket:          os.Getenv("STORAGE_BUCKET"),
			AccessKeyID:     os.Getenv("STORAGE_ACCESS_KEY_ID"),
			SecretAccessKey: os.Getenv("STORAGE_SECRET_ACCESS_KEY"),
			PublicBaseURL:   os.Getenv("STORAGE_PUBLIC_BASE_URL"),
		},
	}, nil
}

func parseDemoAutoReset(value string) (bool, error) {
	switch value {
	case "", "true":
		return true, nil
	case "false":
		return false, nil
	default:
		return false, fmt.Errorf("DEMO_AUTO_RESET must be true or false")
	}
}

func parseWebBaseURL(value string) (string, error) {
	if value == "" {
		return "http://localhost:3000", nil
	}
	origin, err := url.Parse(value)
	if err != nil || origin.Hostname() == "" || origin.User != nil || origin.RawQuery != "" ||
		origin.ForceQuery || origin.Fragment != "" || (origin.Path != "" && origin.Path != "/") {
		return "", fmt.Errorf("WEB_BASE_URL must be the public web origin")
	}
	if origin.Scheme != "https" {
		ip := net.ParseIP(origin.Hostname())
		if origin.Scheme != "http" || (origin.Hostname() != "localhost" && (ip == nil || !ip.IsLoopback())) {
			return "", fmt.Errorf("WEB_BASE_URL must use HTTPS outside loopback")
		}
	}
	return strings.TrimRight(value, "/"), nil
}

func parseTrustedProxies(raw string) ([]netip.Prefix, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	var prefixes []netip.Prefix
	for part := range strings.SplitSeq(raw, ",") {
		entry := strings.TrimSpace(part)
		if entry == "" {
			continue
		}
		if strings.Contains(entry, "/") {
			prefix, err := netip.ParsePrefix(entry)
			if err != nil {
				return nil, fmt.Errorf("parsing TRUSTED_PROXIES entry %q: %w", entry, err)
			}
			if prefix.Addr().Is4In6() && prefix.Bits() >= 96 {
				prefix = netip.PrefixFrom(prefix.Addr().Unmap(), prefix.Bits()-96)
			}
			prefixes = append(prefixes, prefix.Masked())
			continue
		}
		addr, err := netip.ParseAddr(entry)
		if err != nil {
			return nil, fmt.Errorf("parsing TRUSTED_PROXIES entry %q: %w", entry, err)
		}
		addr = addr.Unmap()
		prefixes = append(prefixes, netip.PrefixFrom(addr, addr.BitLen()))
	}
	return prefixes, nil
}

func parseAllowedOrigins(raw string) ([]string, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	check := http.NewCrossOriginProtection()
	var origins []string
	for part := range strings.SplitSeq(raw, ",") {
		origin := strings.TrimSpace(part)
		if origin == "" {
			continue
		}
		if err := check.AddTrustedOrigin(origin); err != nil {
			return nil, fmt.Errorf("parsing ALLOWED_ORIGINS: %w", err)
		}
		origins = append(origins, origin)
	}
	return origins, nil
}

// RequireDatabaseURL returns the configured DATABASE_URL or an error if unset.
func (c Config) RequireDatabaseURL() (string, error) {
	if c.DatabaseURL == "" {
		return "", fmt.Errorf("DATABASE_URL environment variable is required")
	}
	return c.DatabaseURL, nil
}
