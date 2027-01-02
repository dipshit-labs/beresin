package brief

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"
)

const (
	// maxInputDecimalLen caps raw JSON number string length accepted by parseExactNumber
	// and canonicalizeNumber so intermediate decimal digit counts stay far below maxDecimalDigits.
	maxInputDecimalLen = 1 << 19
	// maxDecimalDigits bounds slice allocations in addDecMag/subDecMag against integer overflow.
	maxDecimalDigits = 1 << 20
)

// decInt is a normalized base-10 integer represented as sign + ASCII digits
// with no leading '0'. Zero is represented canonically as neg=false, digits="".
type decInt struct {
	neg    bool
	digits string
}

func decIntFromInt64(v int64) decInt {
	if v == 0 {
		return decInt{}
	}
	if v < 0 {
		return decInt{neg: true, digits: strconv.FormatUint(uint64(-v), 10)}
	}
	return decInt{digits: strconv.FormatInt(v, 10)}
}

func parseDecInt(s string) (decInt, bool) {
	if s == "" {
		return decInt{}, false
	}
	neg := false
	switch s[0] {
	case '-':
		neg = true
		s = s[1:]
	case '+':
		s = s[1:]
	}
	if s == "" {
		return decInt{}, false
	}
	for i := range len(s) {
		if s[i] < '0' || s[i] > '9' {
			return decInt{}, false
		}
	}
	digits := strings.TrimLeft(s, "0")
	if digits == "" {
		return decInt{}, true
	}
	return decInt{neg: neg, digits: digits}, true
}

func (d decInt) sign() int {
	if d.digits == "" {
		return 0
	}
	if d.neg {
		return -1
	}
	return 1
}

func cmpDecMag(a, b string) int {
	if len(a) != len(b) {
		if len(a) < len(b) {
			return -1
		}
		return 1
	}
	return strings.Compare(a, b)
}

func (a decInt) cmp(b decInt) int {
	sa, sb := a.sign(), b.sign()
	if sa != sb {
		if sa < sb {
			return -1
		}
		return 1
	}
	mag := cmpDecMag(a.digits, b.digits)
	if a.neg {
		return -mag
	}
	return mag
}

func addDecMag(a, b string) string {
	if len(a) < len(b) {
		a, b = b, a
	}
	n := len(a)
	if n > maxDecimalDigits {
		panic("brief: decimal digit length exceeds bound")
	}
	out := make([]byte, n)
	carry := byte(0)
	for i := range n {
		sum := (a[n-1-i] - '0') + carry
		if i < len(b) {
			sum += b[len(b)-1-i] - '0'
		}
		if sum >= 10 {
			sum -= 10
			carry = 1
		} else {
			carry = 0
		}
		out[n-1-i] = sum + '0'
	}
	if carry > 0 {
		return "1" + string(out)
	}
	return string(out)
}

// subDecMag computes a - b where a >= b (both normalized non-negative decimal strings).
func subDecMag(a, b string) string {
	n := len(a)
	if n > maxDecimalDigits {
		panic("brief: decimal digit length exceeds bound")
	}
	out := make([]byte, n)
	borrow := 0
	for i := range len(a) {
		diff := int(a[len(a)-1-i]-'0') - borrow
		if i < len(b) {
			diff -= int(b[len(b)-1-i] - '0')
		}
		if diff < 0 {
			diff += 10
			borrow = 1
		} else {
			borrow = 0
		}
		out[len(out)-1-i] = byte(diff) + '0'
	}
	return strings.TrimLeft(string(out), "0")
}

func (a decInt) add(b decInt) decInt {
	if a.digits == "" {
		return b
	}
	if b.digits == "" {
		return a
	}
	if a.neg == b.neg {
		return decInt{neg: a.neg, digits: addDecMag(a.digits, b.digits)}
	}
	switch cmpDecMag(a.digits, b.digits) {
	case 0:
		return decInt{}
	case 1:
		return decInt{neg: a.neg, digits: subDecMag(a.digits, b.digits)}
	default:
		return decInt{neg: b.neg, digits: subDecMag(b.digits, a.digits)}
	}
}

// exactNumber represents a finite JSON number in canonical base-10 form:
// value = (-1 if neg) * int(digits) * 10^lsdExp.
// Zero is represented canonically as neg=false, digits="", lsdExp=0.
// Non-zero values have no leading or trailing '0' characters in digits.
type exactNumber struct {
	neg    bool
	digits string
	lsdExp decInt
}

func parseExactNumber(raw []byte) (exactNumber, bool) {
	if len(raw) == 0 || len(raw) > maxInputDecimalLen {
		return exactNumber{}, false
	}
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
	if s == "" || len(s) > maxInputDecimalLen {
		return exactNumber{}, false
	}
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

	var exp decInt
	if hasExp {
		parsed, ok := parseDecInt(expStr)
		if !ok {
			return exactNumber{}, false
		}
		exp = parsed
	}
	exp = exp.add(decIntFromInt64(int64(trailingZeros) - int64(len(fracPart))))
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
	return n.digits == "" || n.lsdExp.sign() >= 0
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
	nMSD := n.lsdExp.add(decIntFromInt64(int64(len(n.digits) - 1)))
	oMSD := other.lsdExp.add(decIntFromInt64(int64(len(other.digits) - 1)))
	mag := nMSD.cmp(oMSD)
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
	// !n.isInt() guarantees n.lsdExp < 0, so n.lsdExp.digits holds the positive fractional digit count.
	fracDigits := len(n.digits)
	if len(n.lsdExp.digits) <= 19 {
		if v, err := strconv.Atoi(n.lsdExp.digits); err == nil {
			fracDigits = v
		}
	}
	if fracDigits >= len(n.digits) {
		if !awayFromZero {
			return exactNumber{}
		}
		return exactNumber{neg: n.neg, digits: "1"}
	}
	intPart := n.digits[:len(n.digits)-fracDigits]
	if awayFromZero {
		intPart = addDecMag(intPart, "1")
	}
	digits := strings.TrimRight(intPart, "0")
	trailingZeros := len(intPart) - len(digits)
	return exactNumber{neg: n.neg, digits: digits, lsdExp: decIntFromInt64(int64(trailingZeros))}
}

func equalExactNumberPtr(a, b *exactNumber) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.cmp(*b) == 0
}

// ValidNumberBounds reports whether optional JSON number min/max constraints
// are valid finite JSON numbers forming a non-empty interval (and containing
// at least one integer when integerOnly is true), without expanding scientific
// notation exponents.
func ValidNumberBounds(minRaw, maxRaw string, hasMin, hasMax, integerOnly bool) bool {
	var minVal, maxVal exactNumber
	if hasMin {
		var ok bool
		minVal, ok = parseExactNumber([]byte(minRaw))
		if !ok {
			return false
		}
	}
	if hasMax {
		var ok bool
		maxVal, ok = parseExactNumber([]byte(maxRaw))
		if !ok {
			return false
		}
	}
	if hasMin && hasMax {
		if minVal.cmp(maxVal) > 0 {
			return false
		}
		if integerOnly && minVal.ceil().cmp(maxVal.floor()) > 0 {
			return false
		}
	}
	return true
}

// CanonicalAnswerNumber preserves decimal equality without converting through float64.
func CanonicalAnswerNumber(raw json.Number) (json.Number, bool) {
	n, ok := canonicalizeNumber(raw.String())
	if !ok {
		return "", false
	}
	if n.isZero() {
		return "0", true
	}
	digits := n.digits
	if n.neg {
		digits = "-" + digits
	}
	if n.lsdExp.digits != "" {
		digits += "e"
		if n.lsdExp.neg {
			digits += "-"
		}
		digits += n.lsdExp.digits
	}
	return json.Number(digits), true
}
