package catalog

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"image/jpeg"
	"image/png"
	"io"
)

const (
	// imageSniffBytes covers PNG/JPEG/WebP container headers and magic bytes.
	imageSniffBytes = 512
	// maxImageInspectBytes bounds header scanning (e.g. JPEGs with large EXIF segments)
	// while avoiding reading multi-megabyte image payloads during validation.
	maxImageInspectBytes = 2 << 20 // 2 MiB
)

var (
	pngSignature  = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	jpegSignature = []byte{0xff, 0xd8, 0xff}
)

// validateSampleImage inspects the actual uploaded bytes to verify that they form a valid
// PNG, JPEG, or WebP image whose detected format matches expectedContentType.
func validateSampleImage(r io.Reader, expectedContentType string, declaredSize int64) error {
	prefix := make([]byte, imageSniffBytes)
	n, readErr := io.ReadFull(r, prefix)
	if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
		return fmt.Errorf("reading uploaded image header: %w", readErr)
	}
	prefix = prefix[:n]
	if len(prefix) == 0 {
		return errors.New("uploaded image is empty")
	}

	detected, ok := detectSampleImageType(prefix)
	if !ok {
		return errors.New("uploaded bytes do not match a supported PNG, JPEG, or WebP image")
	}
	if detected != expectedContentType {
		return fmt.Errorf("detected image format %s does not match reserved content type %s", detected, expectedContentType)
	}

	remaining := maxImageInspectBytes - int64(len(prefix))
	stream := io.MultiReader(bytes.NewReader(prefix), io.LimitReader(r, remaining))

	switch detected {
	case "image/png":
		cfg, err := png.DecodeConfig(stream)
		if err != nil {
			return fmt.Errorf("invalid PNG image: %w", err)
		}
		if cfg.Width <= 0 || cfg.Height <= 0 {
			return errors.New("invalid PNG image dimensions")
		}
		return nil
	case "image/jpeg":
		cfg, err := jpeg.DecodeConfig(stream)
		if err != nil {
			return fmt.Errorf("invalid JPEG image: %w", err)
		}
		if cfg.Width <= 0 || cfg.Height <= 0 {
			return errors.New("invalid JPEG image dimensions")
		}
		return nil
	case "image/webp":
		return validateWebPHeader(prefix, declaredSize)
	default:
		return fmt.Errorf("unsupported image format %s", detected)
	}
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

// validateWebPHeader validates RIFF/WEBP container bounds and VP8/VP8L/VP8X bitstream headers per RFC 9649.
func validateWebPHeader(prefix []byte, declaredSize int64) error {
	if len(prefix) < 20 {
		return errors.New("truncated WebP header")
	}
	riffSize := binary.LittleEndian.Uint32(prefix[4:8])
	if riffSize < 12 || int64(riffSize)+8 > declaredSize {
		return errors.New("invalid WebP RIFF container size")
	}

	chunkFourCC := string(prefix[12:16])
	chunkSize := binary.LittleEndian.Uint32(prefix[16:20])
	if int64(chunkSize)+20 > declaredSize {
		return errors.New("invalid WebP chunk size")
	}

	switch chunkFourCC {
	case "VP8 ":
		if chunkSize < 10 || len(prefix) < 30 {
			return errors.New("truncated WebP VP8 header")
		}
		// Bit 0 of the 3-byte frame tag is 0 for a keyframe.
		if prefix[20]&0x01 != 0 {
			return errors.New("WebP VP8 stream is not a keyframe")
		}
		if prefix[23] != 0x9d || prefix[24] != 0x01 || prefix[25] != 0x2a {
			return errors.New("invalid WebP VP8 start code")
		}
		width := int(binary.LittleEndian.Uint16(prefix[26:28]) & 0x3fff)
		height := int(binary.LittleEndian.Uint16(prefix[28:30]) & 0x3fff)
		if width <= 0 || height <= 0 {
			return errors.New("invalid WebP VP8 dimensions")
		}
		return nil
	case "VP8L":
		if chunkSize < 5 || len(prefix) < 25 {
			return errors.New("truncated WebP VP8L header")
		}
		if prefix[20] != 0x2f {
			return errors.New("invalid WebP VP8L signature")
		}
		bits := binary.LittleEndian.Uint32(prefix[21:25])
		// Top 3 bits hold the VP8L version number, which must be 0 per RFC 9649.
		if bits>>29 != 0 {
			return errors.New("unsupported WebP VP8L version")
		}
		width := int(bits&0x3fff) + 1
		height := int((bits>>14)&0x3fff) + 1
		if width <= 0 || height <= 0 {
			return errors.New("invalid WebP VP8L dimensions")
		}
		return nil
	case "VP8X":
		if chunkSize != 10 || len(prefix) < 30 {
			return errors.New("invalid WebP VP8X header")
		}
		// Reserved bits (0, 6, 7 of byte 20 and bytes 21..23) must be zero per RFC 9649.
		if prefix[20]&0xc1 != 0 || prefix[21] != 0 || prefix[22] != 0 || prefix[23] != 0 {
			return errors.New("invalid WebP VP8X reserved flags")
		}
		width := (int(prefix[24]) | int(prefix[25])<<8 | int(prefix[26])<<16) + 1
		height := (int(prefix[27]) | int(prefix[28])<<8 | int(prefix[29])<<16) + 1
		if width <= 0 || height <= 0 {
			return errors.New("invalid WebP VP8X dimensions")
		}
		return nil
	default:
		return fmt.Errorf("unsupported WebP chunk %q", chunkFourCC)
	}
}
