package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"golang.org/x/crypto/argon2"
)

const (
	argonMemory         uint32 = 64 * 1024
	argonIterations     uint32 = 3
	argonParallelism    uint8  = 2
	argonSaltLen               = 16
	argonKeyLen         uint32 = 32
	maxConcurrentArgon2        = 4
)

// argon2Sem bounds concurrent 64 MiB Argon2id derivations to prevent memory exhaustion under sign-in bursts.
var argon2Sem = make(chan struct{}, maxConcurrentArgon2)

// dummyPasswordHash is verified when an email is not found so unknown-email
// requests spend comparable CPU time to wrong-password requests.
var dummyPasswordHash = formatArgon2idHash(
	argonMemory,
	argonIterations,
	argonParallelism,
	[]byte("beresin-dummy-00"),
	argon2.IDKey([]byte("dummy-password"), []byte("beresin-dummy-00"), argonIterations, argonMemory, argonParallelism, argonKeyLen),
)

// HashPassword hashes password with Argon2id and a random 16-byte salt in PHC string format.
func HashPassword(password string) (string, error) {
	if password == "" {
		return "", errors.New("password must not be empty")
	}

	salt := make([]byte, argonSaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("generating password salt: %w", err)
	}

	argon2Sem <- struct{}{}
	hash := argon2.IDKey([]byte(password), salt, argonIterations, argonMemory, argonParallelism, argonKeyLen)
	<-argon2Sem
	return formatArgon2idHash(argonMemory, argonIterations, argonParallelism, salt, hash), nil
}

// VerifyPassword verifies a plaintext password against a PHC-encoded Argon2id hash.
func VerifyPassword(password, encodedHash string) (bool, error) {
	params, salt, expectedHash, err := parseArgon2idHash(encodedHash)
	if err != nil {
		return false, err
	}

	argon2Sem <- struct{}{}
	actualHash := argon2.IDKey(
		[]byte(password),
		salt,
		params.iterations,
		params.memory,
		params.parallelism,
		params.keyLen,
	)
	<-argon2Sem

	if subtle.ConstantTimeCompare(actualHash, expectedHash) == 1 {
		return true, nil
	}
	return false, nil
}

type argon2Params struct {
	memory      uint32
	iterations  uint32
	parallelism uint8
	keyLen      uint32
}

func formatArgon2idHash(memory, iterations uint32, parallelism uint8, salt, hash []byte) string {
	return fmt.Sprintf(
		"$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version,
		memory,
		iterations,
		parallelism,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(hash),
	)
}

func parseArgon2idHash(encoded string) (argon2Params, []byte, []byte, error) {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[0] != "" || parts[1] != "argon2id" {
		return argon2Params{}, nil, nil, errors.New("unsupported password hash format")
	}

	var version int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return argon2Params{}, nil, nil, errors.New("unsupported argon2id version")
	}

	var memory, iterations uint64
	var parallelism uint64
	for kv := range strings.SplitSeq(parts[3], ",") {
		k, v, ok := strings.Cut(kv, "=")
		if !ok {
			return argon2Params{}, nil, nil, errors.New("malformed argon2id parameter")
		}
		n, err := strconv.ParseUint(v, 10, 32)
		if err != nil || n == 0 {
			return argon2Params{}, nil, nil, errors.New("invalid argon2id parameter value")
		}
		switch k {
		case "m":
			memory = n
		case "t":
			iterations = n
		case "p":
			if n > 255 {
				return argon2Params{}, nil, nil, errors.New("argon2id parallelism out of range")
			}
			parallelism = n
		default:
			return argon2Params{}, nil, nil, errors.New("unknown argon2id parameter")
		}
	}
	if memory == 0 || iterations == 0 || parallelism == 0 {
		return argon2Params{}, nil, nil, errors.New("missing argon2id parameters")
	}

	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil || len(salt) == 0 {
		return argon2Params{}, nil, nil, errors.New("invalid argon2id salt")
	}

	hash, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil || len(hash) == 0 || len(hash) > 1024 {
		return argon2Params{}, nil, nil, errors.New("invalid argon2id hash")
	}

	return argon2Params{
		memory:      uint32(memory),
		iterations:  uint32(iterations),
		parallelism: uint8(parallelism),
		keyLen:      uint32(len(hash)),
	}, salt, hash, nil
}
