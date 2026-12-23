package db

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"runtime"

	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"
)

// DefaultMigrationsDir locates the shared database/migrations directory.
// It checks MIGRATIONS_DIR first, then walks upward from the current working
// directory and finally from this source file's repository path.
func DefaultMigrationsDir() (string, error) {
	if configured := os.Getenv("MIGRATIONS_DIR"); configured != "" {
		abs, err := filepath.Abs(configured)
		if err != nil {
			return "", fmt.Errorf("resolving MIGRATIONS_DIR: %w", err)
		}
		if isDir(abs) {
			return abs, nil
		}
		return "", fmt.Errorf("configured MIGRATIONS_DIR %q does not exist", abs)
	}

	if cwd, err := os.Getwd(); err == nil {
		if found, ok := findMigrationsUpward(cwd); ok {
			return found, nil
		}
	}

	if _, file, _, ok := runtime.Caller(0); ok {
		if found, ok := findMigrationsUpward(filepath.Dir(file)); ok {
			return found, nil
		}
	}

	return "", fmt.Errorf("could not locate database/migrations directory")
}

func findMigrationsUpward(startDir string) (string, bool) {
	dir := startDir
	for {
		candidate := filepath.Join(dir, "database", "migrations")
		if isDir(candidate) {
			return candidate, true
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", false
		}
		dir = parent
	}
}

func isDir(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func openMigrationProvider(ctx context.Context, databaseURL, migrationsDir string) (*goose.Provider, *sql.DB, error) {
	if databaseURL == "" {
		return nil, nil, fmt.Errorf("database URL is required")
	}
	if !isDir(migrationsDir) {
		return nil, nil, fmt.Errorf("migrations directory %q does not exist", migrationsDir)
	}

	sqlDB, err := sql.Open("pgx", databaseURL)
	if err != nil {
		return nil, nil, fmt.Errorf("opening sql connection for migrations: %w", err)
	}
	if err := sqlDB.PingContext(ctx); err != nil {
		_ = sqlDB.Close()
		return nil, nil, fmt.Errorf("pinging database for migrations: %w", err)
	}

	sessionLocker, err := lock.NewPostgresSessionLocker()
	if err != nil {
		_ = sqlDB.Close()
		return nil, nil, fmt.Errorf("creating postgres session locker: %w", err)
	}

	provider, err := goose.NewProvider(
		goose.DialectPostgres,
		sqlDB,
		os.DirFS(migrationsDir),
		goose.WithSessionLocker(sessionLocker),
	)
	if err != nil {
		_ = sqlDB.Close()
		return nil, nil, fmt.Errorf("creating goose provider: %w", err)
	}

	return provider, sqlDB, nil
}

// MigrateUp applies all pending SQL migrations from migrationsDir.
func MigrateUp(ctx context.Context, databaseURL, migrationsDir string) error {
	provider, sqlDB, err := openMigrationProvider(ctx, databaseURL, migrationsDir)
	if err != nil {
		return err
	}
	defer func() { _ = sqlDB.Close() }()

	if _, err := provider.Up(ctx); err != nil {
		return fmt.Errorf("applying migrations up: %w", err)
	}
	return nil
}

// MigrateDown rolls back the most recently applied SQL migration.
func MigrateDown(ctx context.Context, databaseURL, migrationsDir string) error {
	provider, sqlDB, err := openMigrationProvider(ctx, databaseURL, migrationsDir)
	if err != nil {
		return err
	}
	defer func() { _ = sqlDB.Close() }()

	if _, err := provider.Down(ctx); err != nil {
		return fmt.Errorf("rolling back last migration: %w", err)
	}
	return nil
}

// MigrateDownToZero rolls back all applied SQL migrations.
func MigrateDownToZero(ctx context.Context, databaseURL, migrationsDir string) error {
	provider, sqlDB, err := openMigrationProvider(ctx, databaseURL, migrationsDir)
	if err != nil {
		return err
	}
	defer func() { _ = sqlDB.Close() }()

	if _, err := provider.DownTo(ctx, 0); err != nil {
		return fmt.Errorf("rolling back migrations to version 0: %w", err)
	}
	return nil
}

// MigrateStatus returns the applied and pending status of all SQL migrations.
func MigrateStatus(ctx context.Context, databaseURL, migrationsDir string) ([]*goose.MigrationStatus, error) {
	provider, sqlDB, err := openMigrationProvider(ctx, databaseURL, migrationsDir)
	if err != nil {
		return nil, err
	}
	defer func() { _ = sqlDB.Close() }()

	statuses, err := provider.Status(ctx)
	if err != nil {
		return nil, fmt.Errorf("reading migration status: %w", err)
	}
	return statuses, nil
}
