package brief

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"strings"
)

// exactNumber represents a finite JSON number in canonical base-10 form:
// value = (-1 if neg) * int(digits) * 10^lsdExp.
// Zero is represented canonically as neg=false, digits="", lsdExp=nil.
// Non-zero values have no leading or trailing '0' characters in digits.
type exactNumber struct {
	neg    bool
	digits string
	lsdExp *big.Int
}

func parseExactNumber(raw []byte) (exactNumber, bool) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return exactNumber{}, false
	}
	num, ok := v.(json.Number)
	if !ok {
		return exactNumber{}, false
	}
	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		return exactNumber{}, false
	}
	return canonicalizeNumber(string(num))
}

func canonicalizeNumber(s string) (exactNumber, bool) {
	neg := false
	if strings.HasPrefix(s, "-") {
		neg = true
		s = s[1:]
	}
	mantissa, expStr, hasExp := strings.Cut(s, "e")
	if !hasExp {
		mantissa, expStr, hasExp = strings.Cut(s, "E")
	}
	intPart, fracPart, _ := strings.Cut(mantissa, ".")
	allDigits := strings.TrimLeft(intPart+fracPart, "0")
	if allDigits == "" {
		return exactNumber{}, true
	}
	digits := strings.TrimRight(allDigits, "0")
	trailingZeros := len(allDigits) - len(digits)

	exp := new(big.Int)
	if hasExp {
		if _, ok := exp.SetString(expStr, 10); !ok {
			return exactNumber{}, false
		}
	}
	exp.Add(exp, big.NewInt(int64(trailingZeros)-int64(len(fracPart))))
	return exactNumber{neg: neg, digits: digits, lsdExp: exp}, true
}

func (n *exactNumber) UnmarshalJSON(raw []byte) error {
	parsed, ok := parseExactNumber(raw)
	if !ok {
		return errors.New("invalid json number")
	}
	*n = parsed
	return nil
}

func (n exactNumber) isZero() bool {
	return n.digits == ""
}

func (n exactNumber) isInt() bool {
	return n.digits == "" || n.lsdExp.Sign() >= 0
}

func (n exactNumber) cmp(other exactNumber) int {
	if n.isZero() && other.isZero() {
		return 0
	}
	if n.isZero() {
		if other.neg {
			return 1
		}
		return -1
	}
	if other.isZero() {
		if n.neg {
			return -1
		}
		return 1
	}
	if n.neg != other.neg {
		if n.neg {
			return -1
		}
		return 1
	}
	nMSD := new(big.Int).Add(n.lsdExp, big.NewInt(int64(len(n.digits)-1)))
	oMSD := new(big.Int).Add(other.lsdExp, big.NewInt(int64(len(other.digits)-1)))
	mag := nMSD.Cmp(oMSD)
	if mag == 0 {
		mag = strings.Compare(n.digits, other.digits)
	}
	if n.neg {
		return -mag
	}
	return mag
}

func (n exactNumber) ceil() exactNumber {
	if n.isInt() {
		return n
	}
	return n.roundToInt(!n.neg)
}

func (n exactNumber) floor() exactNumber {
	if n.isInt() {
		return n
	}
	return n.roundToInt(n.neg)
}

func (n exactNumber) roundToInt(awayFromZero bool) exactNumber {
	fracDigits := new(big.Int).Neg(n.lsdExp)
	if !fracDigits.IsInt64() || fracDigits.Int64() >= int64(len(n.digits)) {
		if !awayFromZero {
			return exactNumber{}
		}
		return exactNumber{neg: n.neg, digits: "1", lsdExp: big.NewInt(0)}
	}
	intPart := n.digits[:len(n.digits)-int(fracDigits.Int64())]
	if awayFromZero {
		intPart = addOneDecimal(intPart)
	}
	digits := strings.TrimRight(intPart, "0")
	trailingZeros := len(intPart) - len(digits)
	return exactNumber{neg: n.neg, digits: digits, lsdExp: big.NewInt(int64(trailingZeros))}
}

func addOneDecimal(digits string) string {
	buf := []byte(digits)
	for i := len(buf) - 1; i >= 0; i-- {
		if buf[i] < '9' {
			buf[i]++
			return string(buf)
		}
		buf[i] = '0'
	}
	return "1" + string(buf)
}

func equalExactNumberPtr(a, b *exactNumber) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.cmp(*b) == 0
}
