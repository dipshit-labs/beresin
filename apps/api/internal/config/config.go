package config

import (
	"fmt"
	"os"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/db"
)

// Config holds runtime settings for the Beresin API binary.
type Config struct {
	DatabaseURL   string
	Addr          string
	MigrationsDir string
	Storage       boundaries.S3Config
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

	return Config{
		DatabaseURL:   os.Getenv("DATABASE_URL"),
		Addr:          addr,
		MigrationsDir: migrationsDir,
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

// RequireDatabaseURL returns the configured DATABASE_URL or an error if unset.
func (c Config) RequireDatabaseURL() (string, error) {
	if c.DatabaseURL == "" {
		return "", fmt.Errorf("DATABASE_URL environment variable is required")
	}
	return c.DatabaseURL, nil
}
