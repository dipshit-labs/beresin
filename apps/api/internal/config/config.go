package config

import (
	"fmt"
	"net/http"
	"net/netip"
	"os"
	"strings"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/db"
)

// Config holds runtime settings for the Beresin API binary.
type Config struct {
	DatabaseURL    string
	Addr           string
	MigrationsDir  string
	AllowedOrigins []string
	TrustedProxies []netip.Prefix
	Storage        boundaries.S3Config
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

	return Config{
		DatabaseURL:    os.Getenv("DATABASE_URL"),
		Addr:           addr,
		MigrationsDir:  migrationsDir,
		AllowedOrigins: allowedOrigins,
		TrustedProxies: trustedProxies,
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
