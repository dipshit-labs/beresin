package catalog

import (
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // Embed IANA timezone database so timeZone validation works in minimal containers.

	"github.com/google/uuid"
)

// MaxMoneyAmount matches PricingAmount in contracts/messaging/v1/schemas/common.schema.json (2^53 - 1).
const MaxMoneyAmount int64 = 9007199254740991

var (
	currencyPattern  = regexp.MustCompile(`^[A-Z]{3}$`)
	slugPattern      = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	startTimePattern = regexp.MustCompile(`^(?:[01][0-9]|2[0-3]):[0-5][0-9]$`)
	endTimePattern   = regexp.MustCompile(`^(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00)$`)

	validDaysOfWeek = map[string]struct{}{
		"monday":    {},
		"tuesday":   {},
		"wednesday": {},
		"thursday":  {},
		"friday":    {},
		"saturday":  {},
		"sunday":    {},
	}
)

// WorkingPeriod represents a weekly recurring local working window.
type WorkingPeriod struct {
	DayOfWeek string `json:"dayOfWeek"`
	StartTime string `json:"startTime"`
	EndTime   string `json:"endTime"`
}

// CalendarException represents a non-recurring unavailable period [StartsAt, EndsAt).
type CalendarException struct {
	StartsAt time.Time `json:"startsAt"`
	EndsAt   time.Time `json:"endsAt"`
}

// ServicePolicy holds the structured revision rules and free-text terms.
type ServicePolicy struct {
	IncludedRevisions  int    `json:"includedRevisions"`
	ExtraRevisionPrice *int64 `json:"extraRevisionPrice,omitempty"`
	Terms              string `json:"terms"`
}

// Workspace represents a Designer's personal 1:1 Workspace settings.
type Workspace struct {
	ID                   uuid.UUID           `json:"id"`
	DesignerSlug         string              `json:"designerSlug"`
	Currency             string              `json:"currency"`
	IntakeOpen           bool                `json:"intakeOpen"`
	TimeZone             string              `json:"timeZone"`
	WorkingHours         []WorkingPeriod     `json:"workingHours"`
	CalendarExceptions   []CalendarException `json:"calendarExceptions"`
	CapacitySoftLimit    *int                `json:"capacitySoftLimit"`
	DefaultServicePolicy ServicePolicy       `json:"defaultServicePolicy"`
}

// WorkspacePatch describes partial updates to a Workspace.
// Nil pointer fields are left unchanged; CapacitySoftLimitSet controls updating CapacitySoftLimit to nil or a value.
type WorkspacePatch struct {
	Currency             *string
	IntakeOpen           *bool
	TimeZone             *string
	WorkingHours         *[]WorkingPeriod
	CalendarExceptions   *[]CalendarException
	CapacitySoftLimitSet bool
	CapacitySoftLimit    *int
	DefaultServicePolicy *ServicePolicy
}

// ValidateCurrency verifies ISO 4217 uppercase 3-letter currency format.
func ValidateCurrency(currency string) error {
	if !currencyPattern.MatchString(currency) {
		return validationErr("invalid_currency", "Currency must be a 3-letter uppercase ISO 4217 code.", FieldViolation{
			Pointer: "/currency",
			Message: "must match ^[A-Z]{3}$",
		})
	}
	return nil
}

// ValidateSlug verifies a URL-safe lowercase slug of up to 80 characters.
func ValidateSlug(slug, pointer string) error {
	if !validSlug(slug) {
		return validationErr("invalid_slug", "Slug must be lowercase letters, digits, and hyphens up to 80 characters.", FieldViolation{
			Pointer: pointer,
			Message: "must match ^[a-z0-9]+(?:-[a-z0-9]+)*$ and be at most 80 characters",
		})
	}
	return nil
}

func validSlug(slug string) bool {
	return len(slug) <= 80 && slugPattern.MatchString(slug)
}

// ValidateTimeZone verifies an IANA time zone name.
func ValidateTimeZone(tz string) error {
	if tz == "" || strings.EqualFold(tz, "local") || strings.TrimSpace(tz) != tz {
		return validationErr("invalid_time_zone", "Time zone must be a valid IANA time zone.", FieldViolation{
			Pointer: "/timeZone",
			Message: "must be a valid IANA time zone",
		})
	}
	if _, err := time.LoadLocation(tz); err != nil {
		return validationErr("invalid_time_zone", "Time zone must be a valid IANA time zone.", FieldViolation{
			Pointer: "/timeZone",
			Message: "unknown IANA time zone",
		})
	}
	return nil
}

// ValidateWorkingHours verifies non-empty, well-formed, non-overlapping weekly Working Hours.
func ValidateWorkingHours(periods []WorkingPeriod) error {
	if len(periods) == 0 {
		return validationErr("invalid_working_hours", "At least one working period is required.", FieldViolation{
			Pointer: "/workingHours",
			Message: "must contain at least 1 period",
		})
	}

	type minuteRange struct {
		start int
		end   int
		idx   int
	}
	byDay := make(map[string][]minuteRange)

	for i, p := range periods {
		ptr := "/workingHours/" + strconv.Itoa(i)
		if _, ok := validDaysOfWeek[p.DayOfWeek]; !ok {
			return validationErr("invalid_working_hours", "Invalid day of week.", FieldViolation{
				Pointer: ptr + "/dayOfWeek",
				Message: "must be one of monday..sunday",
			})
		}
		if !startTimePattern.MatchString(p.StartTime) {
			return validationErr("invalid_working_hours", "Invalid working period start time.", FieldViolation{
				Pointer: ptr + "/startTime",
				Message: "must be HH:MM between 00:00 and 23:59",
			})
		}
		if !endTimePattern.MatchString(p.EndTime) {
			return validationErr("invalid_working_hours", "Invalid working period end time.", FieldViolation{
				Pointer: ptr + "/endTime",
				Message: "must be HH:MM between 00:00 and 24:00",
			})
		}
		startMin := parseMinutes(p.StartTime)
		endMin := parseMinutes(p.EndTime)
		if endMin <= startMin {
			return validationErr("invalid_working_hours", "Working period endTime must be after startTime.", FieldViolation{
				Pointer: ptr + "/endTime",
				Message: "must be later than startTime",
			})
		}
		byDay[p.DayOfWeek] = append(byDay[p.DayOfWeek], minuteRange{start: startMin, end: endMin, idx: i})
	}

	for _, ranges := range byDay {
		slices.SortFunc(ranges, func(a, b minuteRange) int {
			if a.start != b.start {
				return a.start - b.start
			}
			return a.end - b.end
		})
		for i := 1; i < len(ranges); i++ {
			if ranges[i].start < ranges[i-1].end {
				return validationErr("invalid_working_hours", "Working periods on the same day must not overlap.", FieldViolation{
					Pointer: "/workingHours/" + strconv.Itoa(ranges[i].idx),
					Message: "overlaps another working period on the same day",
				})
			}
		}
	}

	return nil
}

func parseMinutes(hhmm string) int {
	h, _ := strconv.Atoi(hhmm[:2])
	m, _ := strconv.Atoi(hhmm[3:5])
	return h*60 + m
}

// ValidateCalendarExceptions verifies that each calendar exception ends strictly after it starts.
func ValidateCalendarExceptions(exceptions []CalendarException) error {
	for i, ex := range exceptions {
		ptr := "/calendarExceptions/" + strconv.Itoa(i)
		if ex.StartsAt.IsZero() {
			return validationErr("invalid_calendar_exception", "Calendar exception startsAt is required.", FieldViolation{
				Pointer: ptr + "/startsAt",
				Message: "must be a valid RFC 3339 timestamp",
			})
		}
		if ex.EndsAt.IsZero() || !ex.EndsAt.After(ex.StartsAt) {
			return validationErr("invalid_calendar_exception", "Calendar exception endsAt must be after startsAt.", FieldViolation{
				Pointer: ptr + "/endsAt",
				Message: "must be later than startsAt",
			})
		}
	}
	return nil
}

// ValidateServicePolicy validates includedRevisions and optional extraRevisionPrice.
func ValidateServicePolicy(policy ServicePolicy, basePointer string) error {
	if policy.IncludedRevisions < 0 || policy.IncludedRevisions > math.MaxInt32 {
		return validationErr("invalid_policy", "Included revisions must be a non-negative 32-bit integer.", FieldViolation{
			Pointer: basePointer + "/includedRevisions",
			Message: "must be between 0 and 2147483647",
		})
	}
	if policy.ExtraRevisionPrice != nil {
		if err := ValidateMoneyAmount(*policy.ExtraRevisionPrice, basePointer+"/extraRevisionPrice"); err != nil {
			return err
		}
	}
	return nil
}

// ValidateMoneyAmount validates a non-negative integer pricing amount within IEEE-754 safe integer bounds.
func ValidateMoneyAmount(amount int64, pointer string) error {
	if amount < 0 || amount > MaxMoneyAmount {
		return validationErr("invalid_amount", "Amount must be a non-negative integer.", FieldViolation{
			Pointer: pointer,
			Message: "must be between 0 and 9007199254740991",
		})
	}
	return nil
}
