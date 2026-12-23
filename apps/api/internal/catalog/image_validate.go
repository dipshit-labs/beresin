package catalog

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"

	"golang.org/x/image/riff"
	"golang.org/x/image/webp"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

const (
	// maxSampleImageDimension caps width and height individually to block extreme aspect-ratio bombs.
	maxSampleImageDimension = 8192
	// maxSampleImagePixels caps total decoded pixels (16 MP -> ~64 MB RGBA / ~128 MB NRGBA64 max per decode)
	// before any full pixel buffer is allocated.
	maxSampleImagePixels = 16_777_216
)

var (
	pngSignature  = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	jpegSignature = []byte{0xff, 0xd8, 0xff}
)

// imageFormatError marks a verified content/format violation (as opposed to a transport or context I/O error).
type imageFormatError struct {
	message string
}

func (e *imageFormatError) Error() string {
	return e.message
}

func invalidImageFormat(msg string) error {
	return &imageFormatError{message: msg}
}

// validateSampleImage reads and completely decodes the uploaded image under strict size,
// dimension and pixel-count limits, requiring the detected format to match
// expectedContentType (image/png, image/jpeg, or image/webp).
// Returns *imageFormatError for content violations and preserves storage read errors.
func validateSampleImage(r io.Reader, expectedContentType string, declaredSize int64) error {
	if declaredSize < 1 || declaredSize > boundaries.MaxUploadSizeBytes {
		return invalidImageFormat("uploaded file size is outside allowed bounds")
	}

	data, err := io.ReadAll(io.LimitReader(r, declaredSize+1))
	if err != nil {
		return fmt.Errorf("reading uploaded image: %w", err)
	}
	if int64(len(data)) != declaredSize {
		return invalidImageFormat("uploaded image size does not match reservation")
	}

	detected, ok := detectSampleImageType(data)
	if !ok {
		return invalidImageFormat("uploaded bytes do not match a supported PNG, JPEG, or WebP image")
	}
	if detected != expectedContentType {
		return invalidImageFormat("detected image format does not match reserved content type")
	}

	switch detected {
	case "image/png":
		return validateCompletePNG(data)
	case "image/jpeg":
		return validateCompleteJPEG(data)
	case "image/webp":
		return validateCompleteWebP(data)
	default:
		return invalidImageFormat("unsupported image format")
	}
}

func validateCompletePNG(data []byte) error {
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return invalidImageFormat("uploaded file is not a valid PNG image")
	}
	if err := validateImageDimensions(cfg); err != nil {
		return err
	}
	if _, err := png.Decode(bytes.NewReader(data)); err != nil {
		return invalidImageFormat("uploaded PNG image data could not be decoded")
	}
	return nil
}

func validateCompleteJPEG(data []byte) error {
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return invalidImageFormat("uploaded file is not a valid JPEG image")
	}
	if err := validateImageDimensions(cfg); err != nil {
		return err
	}
	if _, err := jpeg.Decode(bytes.NewReader(data)); err != nil {
		return invalidImageFormat("uploaded JPEG image data could not be decoded")
	}
	return nil
}

func validateCompleteWebP(data []byte) error {
	if len(data) < 12 {
		return invalidImageFormat("truncated WebP header")
	}
	riffSize := int64(binary.LittleEndian.Uint32(data[4:8]))
	if riffSize < 12 || riffSize+8 != int64(len(data)) {
		return invalidImageFormat("invalid WebP RIFF container size")
	}

	// webp.Decode returns after decoding the image chunk. Read through the end
	// of the container to catch incomplete metadata chunks or missing padding.
	_, chunks, err := riff.NewReader(bytes.NewReader(data))
	if err != nil {
		return invalidImageFormat("invalid WebP RIFF container")
	}
	seenImageChunk := false
	for {
		id, _, _, err := chunks.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return invalidImageFormat("invalid WebP RIFF chunk")
		}
		switch string(id[:]) {
		case "VP8 ", "VP8L":
			if seenImageChunk {
				return invalidImageFormat("WebP contains multiple image chunks")
			}
			seenImageChunk = true
		case "VP8X", "ICCP", "ALPH":
			// RFC 9649 requires these chunks to precede the image bitstream.
			if seenImageChunk {
				return invalidImageFormat("WebP contains a misplaced image header, color profile, or alpha chunk")
			}
		}
	}

	cfg, err := webp.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return invalidImageFormat("uploaded file is not a valid WebP image")
	}
	if err := validateImageDimensions(cfg); err != nil {
		return err
	}
	if _, err := webp.Decode(bytes.NewReader(data)); err != nil {
		return invalidImageFormat("uploaded WebP image data could not be decoded")
	}
	return nil
}

func validateImageDimensions(cfg image.Config) error {
	if cfg.Width <= 0 || cfg.Height <= 0 {
		return invalidImageFormat("uploaded image has invalid dimensions")
	}
	if cfg.Width > maxSampleImageDimension || cfg.Height > maxSampleImageDimension {
		return invalidImageFormat("uploaded image dimensions exceed maximum allowed size")
	}
	if int64(cfg.Width)*int64(cfg.Height) > maxSampleImagePixels {
		return invalidImageFormat("uploaded image pixel count exceeds maximum allowed limit")
	}
	return nil
}

func detectSampleImageType(prefix []byte) (string, bool) {
	if bytes.HasPrefix(prefix, pngSignature) {
		return "image/png", true
	}
	if bytes.HasPrefix(prefix, jpegSignature) {
		return "image/jpeg", true
	}
	if len(prefix) >= 12 && string(prefix[0:4]) == "RIFF" && string(prefix[8:12]) == "WEBP" {
		return "image/webp", true
	}
	return "", false
}
