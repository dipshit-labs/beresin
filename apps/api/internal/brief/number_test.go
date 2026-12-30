package brief_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
)

func TestValidNumberBoundsHandlesHugeExponentsAndLengthCap(t *testing.T) {
	t.Parallel()

	assert.True(t, brief.ValidNumberBounds("1e-1000000", "1", true, true, false))
	assert.True(t, brief.ValidNumberBounds("1e-1000000", "1", true, true, true))
	assert.False(t, brief.ValidNumberBounds("1e-1000000", "0.5", true, true, true))
	assert.True(t, brief.ValidNumberBounds("-1e-1000000", "0", true, true, true))
	assert.True(t, brief.ValidNumberBounds("1e308", "2e308", true, true, true))
	assert.False(t, brief.ValidNumberBounds("2e308", "1e308", true, true, false))
	assert.False(t, brief.ValidNumberBounds("1.2", "1.8", true, true, true))
	assert.False(t, brief.ValidNumberBounds("not-a-number", "", true, false, false))

	oversized := "1" + strings.Repeat("0", 1<<20)
	assert.False(t, brief.ValidNumberBounds(oversized, "", true, false, false))
}
