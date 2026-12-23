package httpapi_test

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

type problemResponse struct {
	Type   string `json:"type"`
	Title  string `json:"title"`
	Status int    `json:"status"`
	Code   string `json:"code"`
	Detail string `json:"detail"`
	Errors []struct {
		Pointer string `json:"pointer"`
		Message string `json:"message"`
	} `json:"errors"`
}

func doJSONRequest(t *testing.T, client *http.Client, method, url string, body any, cookies ...*http.Cookie) *http.Response {
	t.Helper()

	var reader *bytes.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		require.NoError(t, err)
		reader = bytes.NewReader(raw)
	} else {
		reader = bytes.NewReader(nil)
	}

	req, err := http.NewRequestWithContext(t.Context(), method, url, reader)
	require.NoError(t, err)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for _, c := range cookies {
		if c != nil {
			req.AddCookie(c)
		}
	}

	resp, err := client.Do(req)
	require.NoError(t, err)
	return resp
}

func doRawJSONRequest(t *testing.T, client *http.Client, method, url, rawBody string, cookies ...*http.Cookie) *http.Response {
	t.Helper()

	req, err := http.NewRequestWithContext(t.Context(), method, url, strings.NewReader(rawBody))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	for _, c := range cookies {
		if c != nil {
			req.AddCookie(c)
		}
	}

	resp, err := client.Do(req)
	require.NoError(t, err)
	return resp
}

func findCookie(cookies []*http.Cookie, name string) *http.Cookie {
	for _, c := range cookies {
		if c.Name == name {
			return c
		}
	}
	return nil
}

func decodeProblem(t *testing.T, resp *http.Response) problemResponse {
	t.Helper()
	assert.Contains(t, resp.Header.Get("Content-Type"), "application/problem+json")
	var p problemResponse
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&p))
	assert.Equal(t, resp.StatusCode, p.Status)
	assert.NotEmpty(t, p.Type)
	assert.NotEmpty(t, p.Title)
	assert.NotEmpty(t, p.Code)
	return p
}

func createDesignerWithWorkspace(t *testing.T, env *testutil.TestEnv, email, password, slug string) (uuid.UUID, uuid.UUID) {
	t.Helper()
	ctx := t.Context()

	designerID := uuid.New()
	workspaceID := uuid.New()
	hash, err := auth.HashPassword(password)
	require.NoError(t, err)
	require.True(t, strings.HasPrefix(hash, "$argon2id$"))

	_, err = env.Pool.Exec(ctx, `
		INSERT INTO designers (id, email, password_hash)
		VALUES ($1, $2, $3)
	`, designerID, email, hash)
	require.NoError(t, err)

	_, err = env.Pool.Exec(ctx, `
		INSERT INTO workspaces (
			id, designer_id, designer_slug, is_demo, currency, intake_open, time_zone,
			working_hours, calendar_exceptions, capacity_soft_limit,
			default_policy_included_revisions, default_policy_extra_revision_price, default_policy_terms
		)
		VALUES (
			$1, $2, $3, FALSE, 'IDR', TRUE, 'Asia/Jakarta',
			'[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]'::jsonb,
			'[]'::jsonb, 2, 2, 50000, 'Standard terms'
		)
	`, workspaceID, designerID, slug)
	require.NoError(t, err)

	return designerID, workspaceID
}

func signInDesigner(t *testing.T, env *testutil.TestEnv, email, password string) *http.Cookie {
	t.Helper()
	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/session", map[string]any{
		"email":    email,
		"password": password,
	})
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	cookie := findCookie(resp.Cookies(), "designer_session")
	require.NotNil(t, cookie)
	return cookie
}

func makeValidPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.RGBA{R: 12, G: 34, B: 56, A: 255})
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, img))
	return buf.Bytes()
}

// makeValidPNGOfExactSize returns a real decodable PNG padded to exactSize bytes
// using a valid ancillary tEXt chunk before IEND.
func makeValidPNGOfExactSize(t *testing.T, exactSize int) []byte {
	t.Helper()
	base := makeValidPNG(t)
	// Strip the 12-byte IEND chunk (length 0 + "IEND" + CRC32) so we can insert tEXt before IEND.
	require.Greater(t, len(base), 12)
	prefix := base[:len(base)-12]
	iend := base[len(base)-12:]

	// tEXt chunk overhead: 4 (len) + 4 ("tEXt") + 4 (CRC) = 12 bytes.
	payloadLen := exactSize - len(prefix) - len(iend) - 12
	require.GreaterOrEqual(t, payloadLen, 2, "exactSize too small for PNG tEXt chunk")

	payload := make([]byte, payloadLen)
	payload[0] = 'p' // keyword "p" followed by NUL separator (byte 0) and zero-filled text value.
	chunk := makePNGChunk("tEXt", payload)

	out := make([]byte, 0, exactSize)
	out = append(out, prefix...)
	out = append(out, chunk...)
	out = append(out, iend...)
	require.Len(t, out, exactSize)
	return out
}

// makePNGHeaderOnly builds a PNG with a valid IHDR (and valid IEND) but NO IDAT image data.
func makePNGHeaderOnly(width, height uint32) []byte {
	ihdr := make([]byte, 13)
	binary.BigEndian.PutUint32(ihdr[0:4], width)
	binary.BigEndian.PutUint32(ihdr[4:8], height)
	ihdr[8] = 8 // bit depth
	ihdr[9] = 6 // color type: RGBA (non-paletted)

	var out []byte
	out = append(out, 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n')
	out = append(out, makePNGChunk("IHDR", ihdr)...)
	out = append(out, makePNGChunk("IEND", nil)...)
	return out
}

func makePNGChunk(chunkType string, data []byte) []byte {
	var buf bytes.Buffer
	var lenBuf [4]byte
	binary.BigEndian.PutUint32(lenBuf[:], uint32(len(data)))
	buf.Write(lenBuf[:])
	buf.WriteString(chunkType)
	buf.Write(data)
	h := crc32.NewIEEE()
	_, _ = h.Write([]byte(chunkType))
	_, _ = h.Write(data)
	var crcBuf [4]byte
	binary.BigEndian.PutUint32(crcBuf[:], h.Sum32())
	buf.Write(crcBuf[:])
	return buf.Bytes()
}

// makeJPEGHeaderOnly returns a real JPEG header (SOI + DQT + SOF0 + DHT) truncated before SOS scan data.
func makeJPEGHeaderOnly(t *testing.T) []byte {
	t.Helper()
	full := makeValidJPEG(t)
	sosIdx := bytes.Index(full, []byte{0xff, 0xda})
	require.Greater(t, sosIdx, 2, "valid JPEG must contain a Start Of Scan marker")
	out := make([]byte, 0, sosIdx+2)
	out = append(out, full[:sosIdx]...)
	out = append(out, 0xff, 0xd9) // EOI without any SOS scan data
	return out
}

func makeValidJPEG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.RGBA{R: 200, G: 100, B: 50, A: 255})
	var buf bytes.Buffer
	require.NoError(t, jpeg.Encode(&buf, img, nil))
	return buf.Bytes()
}

// makeValidWebP returns a real 1x1 lossless WebP (VP8L) image decodable by golang.org/x/image/webp.
func makeValidWebP() []byte {
	return []byte{
		'R', 'I', 'F', 'F',
		0x14, 0x00, 0x00, 0x00, // RIFF size = 20 (total file size = 28)
		'W', 'E', 'B', 'P',
		'V', 'P', '8', 'L',
		0x08, 0x00, 0x00, 0x00, // VP8L chunk size = 8
		0x2f, 0x00, 0x00, 0x00, 0x00, // signature 0x2f + 1x1 (width-1=0, height-1=0, alpha=0, version=0)
		0x88, 0x88, 0x08, // 5 single-symbol Huffman codes for 1x1 pixel
	}
}

// makeValidWebPVP8X returns a real extended WebP (VP8X + VP8L) decodable by golang.org/x/image/webp.
func makeValidWebPVP8X() []byte {
	return []byte{
		'R', 'I', 'F', 'F',
		0x26, 0x00, 0x00, 0x00, // RIFF size = 38 (total file size = 46)
		'W', 'E', 'B', 'P',
		'V', 'P', '8', 'X',
		0x0a, 0x00, 0x00, 0x00, // VP8X chunk size = 10
		0x00, 0x00, 0x00, 0x00, // flags + reserved
		0x00, 0x00, 0x00, // canvas width - 1 = 0 (1px)
		0x00, 0x00, 0x00, // canvas height - 1 = 0 (1px)
		'V', 'P', '8', 'L',
		0x08, 0x00, 0x00, 0x00, // VP8L chunk size = 8
		0x2f, 0x00, 0x00, 0x00, 0x00,
		0x88, 0x88, 0x08,
	}
}
