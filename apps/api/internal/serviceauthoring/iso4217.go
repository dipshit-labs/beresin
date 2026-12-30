package serviceauthoring

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
)

// iso4217MinorUnits mirrors contracts/service-authoring/v2/iso-4217-minor-units.mjs
// (SIX list-one.xml 2026-09-17, all 165 active numeric-exponent currency codes,
// with the repository IDR whole-rupiah override; omits all 13 N.A. codes).
var iso4217MinorUnits = map[string]int{
	// 0 minor digits (17 SIX codes + IDR whole-rupiah override = 18)
	"BIF": 0, "CLP": 0, "DJF": 0, "GNF": 0, "IDR": 0, "ISK": 0,
	"JPY": 0, "KMF": 0, "KRW": 0, "PYG": 0, "RWF": 0, "UGX": 0,
	"UYI": 0, "VND": 0, "VUV": 0, "XAF": 0, "XOF": 0, "XPF": 0,

	// 2 minor digits (138 codes after IDR override)
	"AED": 2, "AFN": 2, "ALL": 2, "AMD": 2, "AOA": 2, "ARS": 2,
	"AUD": 2, "AWG": 2, "AZN": 2, "BAM": 2, "BBD": 2, "BDT": 2,
	"BMD": 2, "BND": 2, "BOB": 2, "BOV": 2, "BRL": 2, "BSD": 2,
	"BTN": 2, "BWP": 2, "BYN": 2, "BZD": 2, "CAD": 2, "CDF": 2,
	"CHE": 2, "CHF": 2, "CHW": 2, "CNY": 2, "COP": 2, "COU": 2,
	"CRC": 2, "CUP": 2, "CVE": 2, "CZK": 2, "DKK": 2, "DOP": 2,
	"DZD": 2, "EGP": 2, "ERN": 2, "ETB": 2, "EUR": 2, "FJD": 2,
	"FKP": 2, "GBP": 2, "GEL": 2, "GHS": 2, "GIP": 2, "GMD": 2,
	"GTQ": 2, "GYD": 2, "HKD": 2, "HNL": 2, "HTG": 2, "HUF": 2,
	"ILS": 2, "INR": 2, "IRR": 2, "JMD": 2, "KES": 2, "KGS": 2,
	"KHR": 2, "KPW": 2, "KYD": 2, "KZT": 2, "LAK": 2, "LBP": 2,
	"LKR": 2, "LRD": 2, "LSL": 2, "MAD": 2, "MDL": 2, "MGA": 2,
	"MKD": 2, "MMK": 2, "MNT": 2, "MOP": 2, "MRU": 2, "MUR": 2,
	"MVR": 2, "MWK": 2, "MXN": 2, "MXV": 2, "MYR": 2, "MZN": 2,
	"NAD": 2, "NGN": 2, "NIO": 2, "NOK": 2, "NPR": 2, "NZD": 2,
	"PAB": 2, "PEN": 2, "PGK": 2, "PHP": 2, "PKR": 2, "PLN": 2,
	"QAR": 2, "RON": 2, "RSD": 2, "RUB": 2, "SAR": 2, "SBD": 2,
	"SCR": 2, "SDG": 2, "SEK": 2, "SGD": 2, "SHP": 2, "SLE": 2,
	"SOS": 2, "SRD": 2, "SSP": 2, "STN": 2, "SVC": 2, "SYP": 2,
	"SZL": 2, "THB": 2, "TJS": 2, "TMT": 2, "TOP": 2, "TRY": 2,
	"TTD": 2, "TWD": 2, "TZS": 2, "UAH": 2, "USD": 2, "USN": 2,
	"UYU": 2, "UZS": 2, "VED": 2, "VES": 2, "WST": 2, "XAD": 2,
	"XCD": 2, "XCG": 2, "YER": 2, "ZAR": 2, "ZMW": 2, "ZWG": 2,

	// 3 minor digits (7 codes)
	"BHD": 3, "IQD": 3, "JOD": 3, "KWD": 3, "LYD": 3, "OMR": 3, "TND": 3,

	// 4 minor digits (2 codes)
	"CLF": 4, "UYW": 4,
}

// IsSupportedISOCurrency reports whether code has an authoritative numeric ISO 4217 minor-unit exponent.
func IsSupportedISOCurrency(code string) bool {
	_, ok := iso4217MinorUnits[code]
	return ok
}

// FormatMoney formats a non-negative integer minor-unit Money value using exact integer
// division and modulo against the currency's authoritative ISO 4217 minor-unit exponent.
func FormatMoney(m pricing.Money) (string, error) {
	minorUnits, ok := iso4217MinorUnits[m.Currency]
	if !ok {
		return "", fmt.Errorf("unsupported or non-decimal currency code for ISO 4217 minor-unit formatting: %s", m.Currency)
	}
	if m.Amount < 0 || m.Amount > pricing.MaxSafeInt {
		return "", fmt.Errorf("money amount %d is out of safe range", m.Amount)
	}
	if minorUnits == 0 {
		return m.Currency + " " + formatGroupedInt64(m.Amount), nil
	}

	divisor := int64(1)
	for range minorUnits {
		divisor *= 10
	}
	major := m.Amount / divisor
	minor := m.Amount % divisor
	minorStr := strconv.FormatInt(minor, 10)
	if len(minorStr) < minorUnits {
		minorStr = strings.Repeat("0", minorUnits-len(minorStr)) + minorStr
	}
	return m.Currency + " " + formatGroupedInt64(major) + "." + minorStr, nil
}

func formatGroupedInt64(v int64) string {
	raw := strconv.FormatInt(v, 10)
	if len(raw) <= 3 {
		return raw
	}
	var b strings.Builder
	b.Grow(len(raw) + (len(raw)-1)/3)
	rem := len(raw) % 3
	if rem > 0 {
		b.WriteString(raw[:rem])
		if rem < len(raw) {
			b.WriteByte(',')
		}
	}
	for i := rem; i < len(raw); i += 3 {
		if i > rem {
			b.WriteByte(',')
		}
		b.WriteString(raw[i : i+3])
	}
	return b.String()
}
