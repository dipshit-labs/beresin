package catalog

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"image/jpeg"
	"image/png"
	"io"
	"math"
)

const (
	// imageSniffBytes covers PNG/JPEG/WebP container headers and magic bytes.
	imageSniffBytes = 512
	// maxImageInspectBytes bounds header scanning (e.g. JPEGs with large EXIF segments
	// or extended WebP files with metadata chunks before image data).
	maxImageInspectBytes = 2 << 20 // 2 MiB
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

// errTrackingReader records any non-EOF I/O error from the underlying reader so decoders that
// normalize read errors cannot mask transient storage failures as invalid image data.
type errTrackingReader struct {
	r       io.Reader
	readErr error
}

func (t *errTrackingReader) Read(p []byte) (int, error) {
	n, err := t.r.Read(p)
	if err != nil && !errors.Is(err, io.EOF) && t.readErr == nil {
		t.readErr = err
	}
	return n, err
}

// validateSampleImage inspects the actual uploaded bytes to verify that they form a valid
// PNG, JPEG, or WebP image whose detected format matches expectedContentType.
// Returns *imageFormatError for invalid/mismatched image bytes, or an unwrapped I/O error on read failure.
func validateSampleImage(r io.Reader, expectedContentType string, declaredSize int64) error {
	tracker := &errTrackingReader{r: r}
	prefix := make([]byte, imageSniffBytes)
	n, readErr := io.ReadFull(tracker, prefix)
	if tracker.readErr != nil {
		return fmt.Errorf("reading uploaded image header: %w", tracker.readErr)
	}
	if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
		return fmt.Errorf("reading uploaded image header: %w", readErr)
	}
	prefix = prefix[:n]
	if len(prefix) == 0 {
		return invalidImageFormat("uploaded image is empty")
	}

	detected, ok := detectSampleImageType(prefix)
	if !ok {
		return invalidImageFormat("uploaded bytes do not match a supported PNG, JPEG, or WebP image")
	}
	if detected != expectedContentType {
		return invalidImageFormat("detected image format does not match reserved content type")
	}

	remaining := maxImageInspectBytes - int64(len(prefix))
	stream := io.MultiReader(bytes.NewReader(prefix), io.LimitReader(tracker, remaining))

	switch detected {
	case "image/png":
		cfg, err := png.DecodeConfig(stream)
		if tracker.readErr != nil {
			return fmt.Errorf("reading PNG image header: %w", tracker.readErr)
		}
		if err != nil || cfg.Width <= 0 || cfg.Height <= 0 {
			return invalidImageFormat("uploaded file is not a valid PNG image")
		}
		return nil
	case "image/jpeg":
		cfg, err := jpeg.DecodeConfig(stream)
		if tracker.readErr != nil {
			return fmt.Errorf("reading JPEG image header: %w", tracker.readErr)
		}
		if err != nil || cfg.Width <= 0 || cfg.Height <= 0 {
			return invalidImageFormat("uploaded file is not a valid JPEG image")
		}
		return nil
	case "image/webp":
		err := validateWebP(stream, declaredSize)
		if tracker.readErr != nil {
			return fmt.Errorf("reading WebP image header: %w", tracker.readErr)
		}
		return err
	default:
		return invalidImageFormat("unsupported image format")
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

// validateWebP validates RIFF/WEBP container bounds and VP8/VP8L/VP8X headers per RFC 9649.
func validateWebP(stream io.Reader, declaredSize int64) error {
	var header [20]byte
	if _, err := io.ReadFull(stream, header[:]); err != nil {
		return invalidImageFormat("truncated WebP header")
	}
	if string(header[0:4]) != "RIFF" || string(header[8:12]) != "WEBP" {
		return invalidImageFormat("invalid WebP RIFF signature")
	}

	riffSize := int64(binary.LittleEndian.Uint32(header[4:8]))
	if riffSize < 12 || riffSize+8 != declaredSize {
		return invalidImageFormat("invalid WebP RIFF container size")
	}

	chunkFourCC := string(header[12:16])
	chunkSize := int64(binary.LittleEndian.Uint32(header[16:20]))
	chunkPadded := chunkSize + (chunkSize & 1)
	if chunkPadded+12 > riffSize {
		return invalidImageFormat("WebP chunk exceeds RIFF container size")
	}

	switch chunkFourCC {
	case "VP8 ":
		if chunkSize < 10 {
			return invalidImageFormat("truncated WebP VP8 header")
		}
		var payload [10]byte
		if _, err := io.ReadFull(stream, payload[:]); err != nil {
			return invalidImageFormat("truncated WebP VP8 frame")
		}
		return validateVP8FrameHeader(payload[:])
	case "VP8L":
		if chunkSize < 5 {
			return invalidImageFormat("truncated WebP VP8L header")
		}
		var payload [5]byte
		if _, err := io.ReadFull(stream, payload[:]); err != nil {
			return invalidImageFormat("truncated WebP VP8L frame")
		}
		return validateVP8LHeader(payload[:])
	case "VP8X":
		if chunkSize != 10 {
			return invalidImageFormat("invalid WebP VP8X chunk size")
		}
		var payload [10]byte
		if _, err := io.ReadFull(stream, payload[:]); err != nil {
			return invalidImageFormat("truncated WebP VP8X header")
		}
		// Reserved bits (0, 6, 7 of byte 0 and bytes 1..3) must be zero per RFC 9649 §2.7.
		if payload[0]&0xc1 != 0 || payload[1] != 0 || payload[2] != 0 || payload[3] != 0 {
			return invalidImageFormat("invalid WebP VP8X reserved flags")
		}
		width := uint64(uint32(payload[4])|uint32(payload[5])<<8|uint32(payload[6])<<16) + 1
		height := uint64(uint32(payload[7])|uint32(payload[8])<<8|uint32(payload[9])<<16) + 1
		if width*height > math.MaxUint32 {
			return invalidImageFormat("WebP VP8X canvas area exceeds specification limit")
		}
		return validateVP8XSubChunks(stream, riffSize-(12+chunkPadded))
	default:
		return invalidImageFormat("unsupported WebP chunk")
	}
}

func validateVP8FrameHeader(payload []byte) error {
	// Bit 0 of the 3-byte frame tag is 0 for a keyframe.
	if payload[0]&0x01 != 0 {
		return invalidImageFormat("WebP VP8 stream is not a keyframe")
	}
	if payload[3] != 0x9d || payload[4] != 0x01 || payload[5] != 0x2a {
		return invalidImageFormat("invalid WebP VP8 start code")
	}
	width := int(binary.LittleEndian.Uint16(payload[6:8]) & 0x3fff)
	height := int(binary.LittleEndian.Uint16(payload[8:10]) & 0x3fff)
	if width <= 0 || height <= 0 {
		return invalidImageFormat("invalid WebP VP8 dimensions")
	}
	return nil
}

func validateVP8LHeader(payload []byte) error {
	if payload[0] != 0x2f {
		return invalidImageFormat("invalid WebP VP8L signature")
	}
	bits := binary.LittleEndian.Uint32(payload[1:5])
	// Top 3 bits hold the VP8L version number, which must be 0 per RFC 9649.
	if bits>>29 != 0 {
		return invalidImageFormat("unsupported WebP VP8L version")
	}
	return nil
}

// validateVP8XSubChunks scans chunks following VP8X to verify a valid image bitstream chunk exists.
func validateVP8XSubChunks(stream io.Reader, remainingBytes int64) error {
	var hdr [8]byte
	for remainingBytes >= 8 {
		if _, err := io.ReadFull(stream, hdr[:]); err != nil {
			return invalidImageFormat("truncated WebP VP8X sub-chunk header")
		}
		fourCC := string(hdr[0:4])
		size := int64(binary.LittleEndian.Uint32(hdr[4:8]))
		padded := size + (size & 1)
		if padded+8 > remainingBytes {
			return invalidImageFormat("WebP VP8X sub-chunk exceeds RIFF container size")
		}
		remainingBytes -= 8 + padded

		switch fourCC {
		case "VP8 ":
			if size < 10 {
				return invalidImageFormat("truncated WebP VP8 sub-chunk")
			}
			var payload [10]byte
			if _, err := io.ReadFull(stream, payload[:]); err != nil {
				return invalidImageFormat("truncated WebP VP8 sub-chunk payload")
			}
			return validateVP8FrameHeader(payload[:])
		case "VP8L":
			if size < 5 {
				return invalidImageFormat("truncated WebP VP8L sub-chunk")
			}
			var payload [5]byte
			if _, err := io.ReadFull(stream, payload[:]); err != nil {
				return invalidImageFormat("truncated WebP VP8L sub-chunk payload")
			}
			return validateVP8LHeader(payload[:])
		case "ANMF":
			// Animated WebP frame header is 16 bytes plus nested bitstream chunk.
			if size < 24 {
				return invalidImageFormat("truncated WebP ANMF frame")
			}
			return nil
		default:
			if _, err := io.CopyN(io.Discard, stream, padded); err != nil {
				return invalidImageFormat("truncated WebP VP8X metadata sub-chunk")
			}
		}
	}
	return invalidImageFormat("WebP VP8X image contains no image bitstream chunk")
}
