package config_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/config"
)

func TestDemoAutoReset(t *testing.T) {
	t.Setenv("DEMO_AUTO_RESET", "")
	cfg, err := config.Load()
	require.NoError(t, err)
	assert.True(t, cfg.DemoAutoReset)

	t.Setenv("DEMO_AUTO_RESET", "false")
	cfg, err = config.Load()
	require.NoError(t, err)
	assert.False(t, cfg.DemoAutoReset)
}

func TestLoadSecurityConfig(t *testing.T) {
	t.Run("parses valid ALLOWED_ORIGINS and TRUSTED_PROXIES", func(t *testing.T) {
		t.Setenv("ALLOWED_ORIGINS", " https://app.beresin.local , http://localhost:3000 ")
		t.Setenv("TRUSTED_PROXIES", "127.0.0.1, 10.0.0.0/8, ::ffff:172.16.0.0/108, ::1")

		cfg, err := config.Load()
		require.NoError(t, err)
		assert.Equal(t, []string{"https://app.beresin.local", "http://localhost:3000"}, cfg.AllowedOrigins)
		require.Len(t, cfg.TrustedProxies, 4)
		assert.Equal(t, "127.0.0.1/32", cfg.TrustedProxies[0].String())
		assert.Equal(t, "10.0.0.0/8", cfg.TrustedProxies[1].String())
		assert.Equal(t, "172.16.0.0/12", cfg.TrustedProxies[2].String())
		assert.Equal(t, "::1/128", cfg.TrustedProxies[3].String())
	})

	t.Run("rejects invalid ALLOWED_ORIGINS", func(t *testing.T) {
		t.Setenv("ALLOWED_ORIGINS", "https://app.beresin.local/with-path")
		t.Setenv("TRUSTED_PROXIES", "")

		_, err := config.Load()
		require.Error(t, err)
	})

	t.Run("rejects invalid TRUSTED_PROXIES", func(t *testing.T) {
		t.Setenv("ALLOWED_ORIGINS", "")
		t.Setenv("TRUSTED_PROXIES", "not-an-ip")

		_, err := config.Load()
		require.Error(t, err)
	})
}
