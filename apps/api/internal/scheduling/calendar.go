package scheduling

import (
	"cmp"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	_ "time/tzdata" // Embed IANA timezone database so timeZone validation works in minimal containers.
)

const secondsPerDay int64 = 86400

var (
	ianaTimeZoneRE = regexp.MustCompile(`^(?:UTC|Etc/UTC|[A-Za-z_]+(?:/[A-Za-z0-9_+.-]+){1,2})$`)
	minValidDate   = mustCalendarDate(1, 1, 1)
	maxValidDate   = mustCalendarDate(9999, 12, 31)
)

// calendarDate is a proleptic Gregorian calendar date represented as whole UTC days
// since 1970-01-01. Comparing and stepping dates uses exact integer arithmetic.
type calendarDate int64

type dateRange struct {
	start calendarDate
	end   calendarDate
}

func mustCalendarDate(year, month, day int) calendarDate {
	t := time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
	return calendarDate(t.Unix() / secondsPerDay)
}

func hasISODateSyntax(s string) bool {
	if len(s) != 10 || s[4] != '-' || s[7] != '-' {
		return false
	}
	if _, ok := parseDigits(s[0:4]); !ok {
		return false
	}
	if _, ok := parseDigits(s[5:7]); !ok {
		return false
	}
	_, ok := parseDigits(s[8:10])
	return ok
}

func parseCalendarDate(s string) (calendarDate, bool) {
	if len(s) != 10 || s[4] != '-' || s[7] != '-' {
		return 0, false
	}
	year, ok := parseDigits(s[0:4])
	if !ok || year < 1 || year > 9999 {
		return 0, false
	}
	month, ok := parseDigits(s[5:7])
	if !ok || month < 1 || month > 12 {
		return 0, false
	}
	day, ok := parseDigits(s[8:10])
	if !ok || day < 1 || day > 31 {
		return 0, false
	}
	t := time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
	if t.Year() != year || int(t.Month()) != month || t.Day() != day {
		return 0, false
	}
	return calendarDate(t.Unix() / secondsPerDay), true
}

func parseCalendarDateRange(startStr, endStr string) (dateRange, bool) {
	start, ok := parseCalendarDate(startStr)
	if !ok {
		return dateRange{}, false
	}
	end, ok := parseCalendarDate(endStr)
	if !ok || end < start {
		return dateRange{}, false
	}
	return dateRange{start: start, end: end}, true
}

func parseDigits(s string) (int, bool) {
	n := 0
	for i := range len(s) {
		c := s[i]
		if c < '0' || c > '9' {
			return 0, false
		}
		n = n*10 + int(c-'0')
	}
	return n, true
}

func (d calendarDate) dateParts() (int, time.Month, int) {
	return time.Unix(int64(d)*secondsPerDay, 0).UTC().Date()
}

func (d calendarDate) weekday() time.Weekday {
	return time.Unix(int64(d)*secondsPerDay, 0).UTC().Weekday()
}

func (d calendarDate) addDays(delta int) (calendarDate, bool) {
	next := d + calendarDate(delta)
	if next < minValidDate || next > maxValidDate {
		return 0, false
	}
	return next, true
}

func (d calendarDate) String() string {
	y, m, day := d.dateParts()
	return fmt.Sprintf("%04d-%02d-%02d", y, int(m), day)
}

func localDateOf(t time.Time, loc *time.Location) calendarDate {
	y, m, day := t.In(loc).Date()
	return mustCalendarDate(y, int(m), day)
}

func loadIanaLocation(tz string) (*time.Location, bool) {
	if len(tz) == 0 || len(tz) > 128 || strings.EqualFold(tz, "local") {
		return nil, false
	}
	if !ianaTimeZoneRE.MatchString(tz) {
		return nil, false
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		return nil, false
	}
	return loc, true
}

// localWallToTime maps a local wall-clock timestamp in loc to an exact UTC instant
// with explicit DST disambiguation:
//   - Repeated fall-back wall-clock times resolve to the earlier occurrence.
//   - Nonexistent spring-forward gap wall-clock times advance forward using the
//     pre-transition offset (never backward like time.Date).
func localWallToTime(d calendarDate, hour, minute, second int, loc *time.Location) time.Time {
	y, m, day := d.dateParts()
	targetUTC := time.Date(y, m, day, hour, minute, second, 0, time.UTC)

	_, approxOff := targetUTC.In(loc).Zone()
	approxUTC := targetUTC.Add(-time.Duration(approxOff) * time.Second)

	probeTimes := [5]time.Time{
		approxUTC.Add(-36 * time.Hour),
		approxUTC.Add(-12 * time.Hour),
		approxUTC,
		approxUTC.Add(12 * time.Hour),
		approxUTC.Add(36 * time.Hour),
	}

	var candidateOffsets [5]int
	offsetCount := 0
	for _, pt := range probeTimes {
		_, off := pt.In(loc).Zone()
		seen := false
		for i := range offsetCount {
			if candidateOffsets[i] == off {
				seen = true
				break
			}
		}
		if !seen {
			candidateOffsets[offsetCount] = off
			offsetCount++
		}
	}

	hasExact := false
	var earliest time.Time
	for i := range offsetCount {
		cand := targetUTC.Add(-time.Duration(candidateOffsets[i]) * time.Second)
		cl := cand.In(loc)
		if cl.Year() == y && cl.Month() == m && cl.Day() == day &&
			cl.Hour() == hour && cl.Minute() == minute && cl.Second() == second {
			if !hasExact || cand.Before(earliest) {
				earliest = cand
				hasExact = true
			}
		}
	}
	if hasExact {
		return earliest.In(loc)
	}

	// Spring-forward gap: advance using the pre-transition offset.
	_, preOff := approxUTC.Add(-12 * time.Hour).In(loc).Zone()
	return targetUTC.Add(-time.Duration(preOff) * time.Second).In(loc)
}

func localMinutesToTime(d calendarDate, totalMinutes int, loc *time.Location) time.Time {
	if totalMinutes == 24*60 {
		nextDay, ok := d.addDays(1)
		if !ok {
			return localWallToTime(d, 23, 59, 59, loc).Add(time.Second)
		}
		return localWallToTime(nextDay, 0, 0, 0, loc)
	}
	return localWallToTime(d, totalMinutes/60, totalMinutes%60, 0, loc)
}

func maxTime(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}
	return b
}

func minTime(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

// localDayIntervals returns all disjoint UTC intervals [start, end) during which
// local clocks in loc display calendar date d, sorted ascending. It uses
// time.Time.ZoneBounds so gap-shifted midnights (e.g. America/Toronto 1919-03-31),
// backward midnight jumps (e.g. America/Goose_Bay 1987-10-25 / 1988-10-29), and
// skipped dates (e.g. Pacific/Apia 2011-12-30) are resolved exactly.
func localDayIntervals(d calendarDate, loc *time.Location) []epochInterval {
	y, m, day := d.dateParts()
	dMidnightUTC := time.Date(y, m, day, 0, 0, 0, 0, time.UTC)
	dNextMidnightUTC := dMidnightUTC.Add(24 * time.Hour)

	// Every historical IANA offset sits strictly within [-24h, +24h], so all instants
	// that could display local date d fall inside [dMidnightUTC - 24h, dNextMidnightUTC + 24h).
	windowStart := dMidnightUTC.Add(-24 * time.Hour)
	windowEnd := dNextMidnightUTC.Add(24 * time.Hour)

	var intervals []epochInterval
	cursor := windowStart
	for cursor.Before(windowEnd) {
		z := cursor.In(loc)
		_, off := z.Zone()
		segStart, segEnd := z.ZoneBounds()
		if segStart.IsZero() || segStart.Before(windowStart) {
			segStart = windowStart
		}
		if segEnd.IsZero() || segEnd.After(windowEnd) {
			segEnd = windowEnd
		}

		offDur := time.Duration(off) * time.Second
		dayStart := dMidnightUTC.Add(-offDur)
		dayEnd := dNextMidnightUTC.Add(-offDur)

		lo := maxTime(segStart, dayStart)
		hi := minTime(segEnd, dayEnd)
		if hi.After(lo) {
			if n := len(intervals); n > 0 && !lo.After(intervals[n-1].end) {
				if hi.After(intervals[n-1].end) {
					intervals[n-1].end = hi
				}
			} else {
				intervals = append(intervals, epochInterval{start: lo, end: hi})
			}
		}

		if !segEnd.After(cursor) {
			break
		}
		cursor = segEnd
	}
	return intervals
}

func parseTimeToMinutes(s string, allow24Hour bool) (int, bool) {
	if allow24Hour && s == "24:00" {
		return 24 * 60, true
	}
	if len(s) != 5 || s[2] != ':' {
		return 0, false
	}
	hour, ok := parseDigits(s[0:2])
	if !ok || hour > 23 {
		return 0, false
	}
	minute, ok := parseDigits(s[3:5])
	if !ok || minute > 59 {
		return 0, false
	}
	return hour*60 + minute, true
}

func dayOfWeekToWeekday(dow DayOfWeek) (time.Weekday, bool) {
	switch dow {
	case DaySunday:
		return time.Sunday, true
	case DayMonday:
		return time.Monday, true
	case DayTuesday:
		return time.Tuesday, true
	case DayWednesday:
		return time.Wednesday, true
	case DayThursday:
		return time.Thursday, true
	case DayFriday:
		return time.Friday, true
	case DaySaturday:
		return time.Saturday, true
	default:
		return 0, false
	}
}

type parsedWorkingPeriod struct {
	startMin int
	endMin   int
}

type parsedWorkingHours [7][]parsedWorkingPeriod

func parseWorkingHours(periods []WorkingPeriod) (parsedWorkingHours, bool) {
	var byDay parsedWorkingHours
	if len(periods) == 0 {
		return byDay, false
	}
	for _, p := range periods {
		wd, ok := dayOfWeekToWeekday(p.DayOfWeek)
		if !ok {
			return byDay, false
		}
		startMin, ok := parseTimeToMinutes(p.StartTime, false)
		if !ok {
			return byDay, false
		}
		endMin, ok := parseTimeToMinutes(p.EndTime, true)
		if !ok || endMin <= startMin {
			return byDay, false
		}
		byDay[wd] = append(byDay[wd], parsedWorkingPeriod{startMin: startMin, endMin: endMin})
	}
	for wd := range 7 {
		dayPeriods := byDay[wd]
		slices.SortFunc(dayPeriods, func(a, b parsedWorkingPeriod) int {
			return cmp.Compare(a.startMin, b.startMin)
		})
		for i := 1; i < len(dayPeriods); i++ {
			if dayPeriods[i].startMin < dayPeriods[i-1].endMin {
				return byDay, false
			}
		}
		byDay[wd] = dayPeriods
	}
	return byDay, true
}

type epochInterval struct {
	start time.Time
	end   time.Time
}

type parsedInterval struct {
	kind   IntervalKind
	allDay dateRange
	timed  epochInterval
}

func parseRFC3339Timestamp(s string) (time.Time, bool) {
	if s == "" {
		return time.Time{}, false
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return time.Time{}, false
	}
	return t, true
}

func parseInterval(iv Interval) (parsedInterval, bool) {
	switch iv.Kind {
	case IntervalKindAllDay:
		if iv.StartsAt != "" || iv.EndsAt != "" {
			return parsedInterval{}, false
		}
		dr, ok := parseCalendarDateRange(iv.StartDate, iv.EndDate)
		if !ok {
			return parsedInterval{}, false
		}
		return parsedInterval{kind: IntervalKindAllDay, allDay: dr}, true
	case IntervalKindTimed:
		if iv.StartDate != "" || iv.EndDate != "" {
			return parsedInterval{}, false
		}
		startsAt, ok := parseRFC3339Timestamp(iv.StartsAt)
		if !ok {
			return parsedInterval{}, false
		}
		endsAt, ok := parseRFC3339Timestamp(iv.EndsAt)
		if !ok || !endsAt.After(startsAt) {
			return parsedInterval{}, false
		}
		return parsedInterval{
			kind:  IntervalKindTimed,
			timed: epochInterval{start: startsAt, end: endsAt},
		}, true
	default:
		return parsedInterval{}, false
	}
}

func parseIntervalToEpochs(iv Interval, loc *time.Location) ([]epochInterval, bool) {
	parsed, ok := parseInterval(iv)
	if !ok {
		return nil, false
	}
	if parsed.kind == IntervalKindTimed {
		return []epochInterval{parsed.timed}, true
	}
	if parsed.allDay.start == parsed.allDay.end {
		return localDayIntervals(parsed.allDay.start, loc), true
	}
	startSpans := localDayIntervals(parsed.allDay.start, loc)
	endSpans := localDayIntervals(parsed.allDay.end, loc)
	var startTime time.Time
	if len(startSpans) > 0 {
		startTime = startSpans[0].start
	} else {
		startTime = localWallToTime(parsed.allDay.start, 0, 0, 0, loc)
	}
	var out []epochInterval
	if len(endSpans) > 0 {
		if endSpans[0].end.After(startTime) {
			out = append(out, epochInterval{start: startTime, end: endSpans[0].end})
		}
		out = append(out, endSpans[1:]...)
		return out, true
	}
	endTime := localMinutesToTime(parsed.allDay.end, 24*60, loc)
	if !endTime.After(startTime) {
		return nil, true
	}
	return []epochInterval{{start: startTime, end: endTime}}, true
}

// workloadSpan represents a validated all-day or timed coverage interval projected
// onto local calendar dates in loc. Timed spans preserve their exact UTC interval so
// exact per-date coverage (including skipped dates and backward midnight jumps) is
// evaluated against localDayIntervals(d, loc).
type workloadSpan struct {
	bounds dateRange
	timed  *epochInterval
}

// projectIntervalToWorkloadSpan validates an all_day or timed interval and computes
// bounding local calendar dates (plus exact UTC bounds for timed intervals).
func projectIntervalToWorkloadSpan(iv Interval, loc *time.Location) (workloadSpan, bool) {
	parsed, ok := parseInterval(iv)
	if !ok {
		return workloadSpan{}, false
	}
	if parsed.kind == IntervalKindAllDay {
		return workloadSpan{bounds: parsed.allDay}, true
	}
	startLocalDate := localDateOf(parsed.timed.start, loc)
	endLocalDate := localDateOf(parsed.timed.end, loc)
	lo := min(startLocalDate, endLocalDate)
	hi := max(startLocalDate, endLocalDate)
	// Pad bounds by 1 day on each side so any date dipped into during a backward
	// or forward midnight transition is always tested against localDayIntervals.
	if prev, ok := lo.addDays(-1); ok {
		lo = prev
	}
	if next, ok := hi.addDays(1); ok {
		hi = next
	}
	timedCopy := parsed.timed
	return workloadSpan{
		bounds: dateRange{start: lo, end: hi},
		timed:  &timedCopy,
	}, true
}

func mergeEpochIntervals(intervals []epochInterval) []epochInterval {
	if len(intervals) == 0 {
		return nil
	}
	sorted := slices.Clone(intervals)
	slices.SortFunc(sorted, func(a, b epochInterval) int {
		return a.start.Compare(b.start)
	})
	merged := make([]epochInterval, 0, len(sorted))
	merged = append(merged, sorted[0])
	for i := 1; i < len(sorted); i++ {
		cur := sorted[i]
		last := &merged[len(merged)-1]
		if !cur.start.After(last.end) {
			if cur.end.After(last.end) {
				last.end = cur.end
			}
		} else {
			merged = append(merged, cur)
		}
	}
	return merged
}

func remainingUnblockedDuration(base epochInterval, mergedBlockers []epochInterval) time.Duration {
	remaining := base.end.Sub(base.start)
	if remaining <= 0 {
		return 0
	}
	for _, block := range mergedBlockers {
		if !block.end.After(base.start) {
			continue
		}
		if !block.start.Before(base.end) {
			break
		}
		overlapStart := base.start
		if block.start.After(overlapStart) {
			overlapStart = block.start
		}
		overlapEnd := base.end
		if block.end.Before(overlapEnd) {
			overlapEnd = block.end
		}
		if overlapEnd.After(overlapStart) {
			remaining -= overlapEnd.Sub(overlapStart)
		}
	}
	if remaining < 0 {
		return 0
	}
	return remaining
}

type dayClassifier struct {
	loc        *time.Location
	hours      parsedWorkingHours
	exceptions []epochInterval
	cache      map[calendarDate]WorkingDayState
}

func newDayClassifier(loc *time.Location, hours parsedWorkingHours, mergedExceptions []epochInterval) *dayClassifier {
	return &dayClassifier{
		loc:        loc,
		hours:      hours,
		exceptions: mergedExceptions,
		cache:      make(map[calendarDate]WorkingDayState),
	}
}

func (c *dayClassifier) classify(d calendarDate) WorkingDayState {
	if state, ok := c.cache[d]; ok {
		return state
	}
	periods := c.hours[d.weekday()]
	if len(periods) == 0 {
		c.cache[d] = WorkingDayNone
		return WorkingDayNone
	}
	daySpans := localDayIntervals(d, c.loc)
	if len(daySpans) == 0 {
		c.cache[d] = WorkingDayNone
		return WorkingDayNone
	}
	var scheduled time.Duration
	var available time.Duration
	for _, p := range periods {
		startTime := localMinutesToTime(d, p.startMin, c.loc)
		endTime := localMinutesToTime(d, p.endMin, c.loc)
		if !endTime.After(startTime) {
			continue
		}
		for _, dayBounds := range daySpans {
			lo := maxTime(startTime, dayBounds.start)
			hi := minTime(endTime, dayBounds.end)
			if !hi.After(lo) {
				continue
			}
			scheduled += hi.Sub(lo)
			available += remainingUnblockedDuration(epochInterval{start: lo, end: hi}, c.exceptions)
		}
	}
	var state WorkingDayState
	switch {
	case scheduled == 0 || available == 0:
		state = WorkingDayNone
	case available < scheduled:
		state = WorkingDayPartial
	default:
		state = WorkingDayFull
	}
	c.cache[d] = state
	return state
}
