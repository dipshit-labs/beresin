package serviceauthoring

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
)

const (
	lexicalSchemaVersion       = 1
	lexicalEditorName          = "lexical"
	maxTextNodeCodePoints      = 2000
	maxLinkTitleCodePoints     = 200
	maxLinkURLCodePoints       = 2048
	maxRenderedPlainTextPoints = 40000
	maxRootChildren            = 200
	maxParagraphChildren       = 200
	maxHeadingChildren         = 100
	maxListChildren            = 100
	maxListItemChildren        = 200
	maxLinkChildren            = 50
	minBlockIndent             = 0
	maxBlockIndent             = 4
)

var (
	lexicalUUIDPattern      = regexp.MustCompile(`^(?:urn:uuid:)?[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$`)
	forbiddenExprPattern    = regexp.MustCompile(`(\{\{|\}\}|\$\{|<\?|<%|\{%)`)
	safeHTTPSURLPattern     = regexp.MustCompile(`^https://(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*(?::[0-9]{1,5})?(?:[/?#][^\s]*)?$`)
	allowedDynamicFields    = map[string]struct{}{"serviceName": {}, "basePrice": {}, "estimatedTurnaroundWorkingDays": {}, "includedRevisionCount": {}, "publicDesignerName": {}}
	allowedTextFormats      = map[int64]struct{}{0: {}, 1: {}, 2: {}, 3: {}, 8: {}, 9: {}, 10: {}, 11: {}}
	allowedHeadingTags      = map[string]struct{}{"h2": {}, "h3": {}, "h4": {}}
	allowedLinkRels         = map[string]struct{}{"noopener noreferrer": {}, "noreferrer": {}}
	allowedBlockFormats     = map[string]struct{}{"": {}, "left": {}, "start": {}, "center": {}, "right": {}, "end": {}, "justify": {}}
	lexicalDocKeys          = keySet("schemaVersion", "editor", "root")
	lexicalRootKeys         = keySet("type", "version", "direction", "format", "indent", "children")
	lexicalParagraphKeys    = keySet("type", "version", "blockId", "direction", "format", "indent", "children")
	lexicalHeadingKeys      = keySet("type", "version", "blockId", "tag", "direction", "format", "indent", "children")
	lexicalListKeys         = keySet("type", "version", "listType", "tag", "start", "direction", "format", "indent", "children")
	lexicalListItemKeys     = keySet("type", "version", "blockId", "value", "direction", "format", "indent", "children")
	lexicalTextKeys         = keySet("type", "version", "text", "format", "style", "detail", "mode")
	lexicalLinebreakKeys    = keySet("type", "version")
	lexicalLinkKeys         = keySet("type", "version", "url", "rel", "target", "title", "children")
	lexicalDynamicFieldKeys = keySet("type", "version", "field")
)

func keySet(keys ...string) map[string]struct{} {
	out := make(map[string]struct{}, len(keys))
	for _, k := range keys {
		out[k] = struct{}{}
	}
	return out
}

func escapeJSONPointerSegment(segment string) string {
	s := strings.ReplaceAll(segment, "~", "~0")
	return strings.ReplaceAll(s, "/", "~1")
}

func joinJSONPointer(basePtr, segment string) string {
	return basePtr + "/" + escapeJSONPointerSegment(segment)
}

func hasNonWhitespace(s string) bool {
	for _, r := range s {
		if !unicode.IsSpace(r) {
			return true
		}
	}
	return false
}

func decodeRawJSONValue(raw []byte) (any, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var val any
	if err := dec.Decode(&val); err != nil {
		return nil, err
	}
	return val, nil
}

func asJSONInt64(v any) (int64, bool) {
	switch n := v.(type) {
	case json.Number:
		s := n.String()
		if strings.ContainsAny(s, ".eE") {
			return 0, false
		}
		i, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			return 0, false
		}
		return i, true
	case int:
		return int64(n), true
	case int64:
		return n, true
	default:
		return 0, false
	}
}

func validateExtraKeys(node map[string]any, allowed map[string]struct{}, ptr string) *ProblemError {
	for k := range node {
		if _, ok := allowed[k]; !ok {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, joinJSONPointer(ptr, k), "unexpected property in Lexical node")
		}
	}
	return nil
}

func isValidDirection(v any) bool {
	if v == nil {
		return true
	}
	s, ok := v.(string)
	return ok && (s == "ltr" || s == "rtl")
}

func isValidSafeHTTPSURL(raw string) bool {
	if utf8.RuneCountInString(raw) > maxLinkURLCodePoints || !safeHTTPSURLPattern.MatchString(raw) {
		return false
	}
	for _, r := range raw {
		if unicode.IsSpace(r) || r <= 0x1f || r >= 0x7f {
			return false
		}
		switch r {
		case '"', '<', '>', '\\', '^', '`', '{', '|', '}':
			return false
		}
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return false
	}
	if parsed.Scheme != "https" || parsed.Hostname() == "" || parsed.User != nil {
		return false
	}
	if portStr := parsed.Port(); portStr != "" {
		port, err := strconv.Atoi(portStr)
		if err != nil || port < 1 || port > 65535 {
			return false
		}
	}
	return true
}

// ValidateLexicalDocument validates a raw Lexical terms JSON document against the restricted
// node allowlist, exact 5-field dynamic token allowlist, safe link rules, duplicate blockIds,
// raw/split expression rules, and non-blank/size bounds.
func ValidateLexicalDocument(raw json.RawMessage, basePtr string) *ProblemError {
	val, err := decodeRawJSONValue(raw)
	if err != nil {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/root", "invalid Lexical terms JSON")
	}
	doc, ok := val.(map[string]any)
	if !ok {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/root", "Lexical terms document must be an object")
	}
	return validateLexicalDocMap(doc, basePtr)
}

func validateLexicalDocMap(doc map[string]any, basePtr string) *ProblemError {
	rootPtr := basePtr + "/root"
	rootVal, ok := doc["root"]
	if !ok {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, rootPtr, "root node is required")
	}
	root, ok := rootVal.(map[string]any)
	if !ok || root["type"] != "root" {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, rootPtr, "root node must have type root")
	}
	if err := validateRootMeta(root, rootPtr); err != nil {
		return err
	}
	childrenVal, ok := root["children"]
	children, isArr := childrenVal.([]any)
	if !ok || !isArr || len(children) == 0 {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, rootPtr+"/children", "root must contain at least one block child")
	}

	seenBlockIDs := make(map[string]struct{})
	for i, child := range children {
		if err := validateBlockNode(child, fmt.Sprintf("%s/children/%d", rootPtr, i), seenBlockIDs); err != nil {
			return err
		}
	}
	if len(children) > maxRootChildren {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, rootPtr+"/children", "root exceeds maximum block children")
	}
	if err := validateExtraKeys(root, lexicalRootKeys, rootPtr); err != nil {
		return err
	}
	if sv, ok := asJSONInt64(doc["schemaVersion"]); !ok || sv != lexicalSchemaVersion {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/schemaVersion", "schemaVersion must be 1")
	}
	if ed, ok := doc["editor"].(string); !ok || ed != lexicalEditorName {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/editor", "editor must be lexical")
	}
	if err := validateExtraKeys(doc, lexicalDocKeys, basePtr); err != nil {
		return err
	}

	placeholderValues := map[string]string{
		"serviceName":                    "X",
		"basePrice":                      "X",
		"estimatedTurnaroundWorkingDays": "X",
		"includedRevisionCount":          "X",
		"publicDesignerName":             "X",
	}
	preview := renderRootPlainText(children, placeholderValues)
	if strings.TrimSpace(preview) == "" || utf8.RuneCountInString(preview) > maxRenderedPlainTextPoints {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, rootPtr, "resolved terms plain text must be non-blank and at most 40000 Unicode code points")
	}
	return nil
}

func validateRootMeta(root map[string]any, rootPtr string) *ProblemError {
	if ver, ok := asJSONInt64(root["version"]); !ok || ver != 1 {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, rootPtr+"/version", "root version must be 1")
	}
	if dir, exists := root["direction"]; !exists || !isValidDirection(dir) {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, rootPtr+"/direction", "invalid root direction")
	}
	if format, ok := root["format"].(string); !ok || format != "" {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, rootPtr+"/format", "root format must be empty string")
	}
	if indent, ok := asJSONInt64(root["indent"]); !ok || indent != 0 {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, rootPtr+"/indent", "root indent must be 0")
	}
	return nil
}

func validateElementMeta(node map[string]any, ptr string) *ProblemError {
	if ver, ok := asJSONInt64(node["version"]); !ok || ver != 1 {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/version", "node version must be 1")
	}
	if dir, exists := node["direction"]; !exists || !isValidDirection(dir) {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/direction", "invalid text direction")
	}
	format, ok := node["format"].(string)
	if !ok {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/format", "invalid block format")
	}
	if _, allowed := allowedBlockFormats[format]; !allowed {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/format", "invalid block format")
	}
	if indent, ok := asJSONInt64(node["indent"]); !ok || indent < minBlockIndent || indent > maxBlockIndent {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/indent", "block indent must be between 0 and 4")
	}
	return nil
}

func recordBlockID(node map[string]any, ptr string, seen map[string]struct{}) *ProblemError {
	id, ok := node["blockId"].(string)
	if !ok || !lexicalUUIDPattern.MatchString(id) {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/blockId", "blockId must be a valid UUID")
	}
	if _, dup := seen[id]; dup {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/blockId", "duplicate blockId in terms document")
	}
	seen[id] = struct{}{}
	return nil
}

func validateBlockNode(raw any, ptr string, seen map[string]struct{}) *ProblemError {
	node, ok := raw.(map[string]any)
	if !ok {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr, "block node must be an object")
	}
	nodeType, _ := node["type"].(string)
	switch nodeType {
	case "paragraph":
		if err := validateElementMeta(node, ptr); err != nil {
			return err
		}
		if err := recordBlockID(node, ptr, seen); err != nil {
			return err
		}
		if err := validateInlineChildren(node["children"], ptr, maxParagraphChildren); err != nil {
			return err
		}
		return validateExtraKeys(node, lexicalParagraphKeys, ptr)
	case "heading":
		tag, ok := node["tag"].(string)
		if !ok {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/tag", "heading tag must be h2, h3, or h4")
		}
		if _, allowed := allowedHeadingTags[tag]; !allowed {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/tag", "heading tag must be h2, h3, or h4")
		}
		if err := validateElementMeta(node, ptr); err != nil {
			return err
		}
		if err := recordBlockID(node, ptr, seen); err != nil {
			return err
		}
		if err := validateInlineChildren(node["children"], ptr, maxHeadingChildren); err != nil {
			return err
		}
		return validateExtraKeys(node, lexicalHeadingKeys, ptr)
	case "list":
		return validateListBlock(node, ptr, seen)
	default:
		return newPointerProblem(http.StatusUnprocessableEntity, CodeUnsupportedLexicalNode, ptr, fmt.Sprintf("unsupported Lexical block node %q", nodeType))
	}
}

func validateListBlock(node map[string]any, ptr string, seen map[string]struct{}) *ProblemError {
	if err := validateElementMeta(node, ptr); err != nil {
		return err
	}
	listType, _ := node["listType"].(string)
	tag, _ := node["tag"].(string)
	start, startOK := asJSONInt64(node["start"])
	switch listType {
	case "bullet":
		if tag != "ul" {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/tag", "bullet list requires tag ul")
		}
		if !startOK || start != 1 {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/start", "bullet list requires start 1")
		}
	case "number":
		if tag != "ol" {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/tag", "number list requires tag ol")
		}
		if !startOK || start < 1 || start > pricing.MaxSafeInt {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/start", "number list start out of safe positive range")
		}
	default:
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/listType", "listType must be bullet or number")
	}

	children, ok := node["children"].([]any)
	if !ok || len(children) == 0 {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/children", "list must contain at least one listitem")
	}
	for i, rawItem := range children {
		itemPtr := fmt.Sprintf("%s/children/%d", ptr, i)
		item, ok := rawItem.(map[string]any)
		if !ok || item["type"] != "listitem" {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeUnsupportedLexicalNode, itemPtr, "list children must be listitem nodes")
		}
		val, ok := asJSONInt64(item["value"])
		if !ok || val < 1 || val > pricing.MaxSafeInt {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, itemPtr+"/value", "listitem value out of safe positive range")
		}
		if err := validateElementMeta(item, itemPtr); err != nil {
			return err
		}
		if err := recordBlockID(item, itemPtr, seen); err != nil {
			return err
		}
		if err := validateInlineChildren(item["children"], itemPtr, maxListItemChildren); err != nil {
			return err
		}
		if err := validateExtraKeys(item, lexicalListItemKeys, itemPtr); err != nil {
			return err
		}
	}
	if len(children) > maxListChildren {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/children", "list exceeds maximum listitem children")
	}
	return validateExtraKeys(node, lexicalListKeys, ptr)
}

func validateInlineChildren(raw any, ptr string, maxItems int) *ProblemError {
	children, ok := raw.([]any)
	if !ok || len(children) == 0 {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/children", "element must contain at least one inline child")
	}
	for i, child := range children {
		if err := validateInlineNode(child, fmt.Sprintf("%s/children/%d", ptr, i)); err != nil {
			return err
		}
	}
	if len(children) > maxItems {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/children", "element exceeds maximum inline children")
	}
	return validateContiguousLiteralRuns(children, ptr)
}

func validateInlineNode(raw any, ptr string) *ProblemError {
	node, ok := raw.(map[string]any)
	if !ok {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr, "inline node must be an object")
	}
	nodeType, _ := node["type"].(string)
	switch nodeType {
	case "text":
		return validateTextNode(node, ptr)
	case "linebreak":
		if ver, ok := asJSONInt64(node["version"]); !ok || ver != 1 {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/version", "linebreak version must be 1")
		}
		return validateExtraKeys(node, lexicalLinebreakKeys, ptr)
	case "dynamic-field":
		return validateDynamicFieldNode(node, ptr)
	case "link":
		return validateLinkNode(node, ptr)
	default:
		return newPointerProblem(http.StatusUnprocessableEntity, CodeUnsupportedLexicalNode, ptr, fmt.Sprintf("unsupported Lexical inline node %q", nodeType))
	}
}

func validateTextNode(node map[string]any, ptr string) *ProblemError {
	if style, ok := node["style"].(string); !ok || style != "" {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/style", "text style must be empty string")
	}
	format, ok := asJSONInt64(node["format"])
	if !ok {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/format", "unsupported text format bitmask")
	}
	if _, allowed := allowedTextFormats[format]; !allowed {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/format", "unsupported text format bitmask")
	}
	text, ok := node["text"].(string)
	if !ok || len(text) == 0 || utf8.RuneCountInString(text) > maxTextNodeCodePoints || forbiddenExprPattern.MatchString(text) {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/text", "invalid or expression-bearing text content")
	}
	if ver, ok := asJSONInt64(node["version"]); !ok || ver != 1 {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/version", "text node version must be 1")
	}
	if detail, ok := asJSONInt64(node["detail"]); !ok || detail != 0 {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/detail", "text node detail must be 0")
	}
	if mode, ok := node["mode"].(string); !ok || mode != "normal" {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/mode", "text node mode must be normal")
	}
	return validateExtraKeys(node, lexicalTextKeys, ptr)
}

func validateDynamicFieldNode(node map[string]any, ptr string) *ProblemError {
	for k := range node {
		if _, allowed := lexicalDynamicFieldKeys[k]; !allowed {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeUnsupportedDynamicField, joinJSONPointer(ptr, k), "dynamic-field nodes cannot carry extra properties")
		}
	}
	field, ok := node["field"].(string)
	if !ok {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeUnsupportedDynamicField, ptr+"/field", "unsupported dynamic field key")
	}
	if _, allowed := allowedDynamicFields[field]; !allowed {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeUnsupportedDynamicField, ptr+"/field", fmt.Sprintf("unsupported dynamic field %q", field))
	}
	if ver, ok := asJSONInt64(node["version"]); !ok || ver != 1 {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/version", "dynamic-field version must be 1")
	}
	return nil
}

func validateLinkNode(node map[string]any, ptr string) *ProblemError {
	if ver, ok := asJSONInt64(node["version"]); !ok || ver != 1 {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/version", "link version must be 1")
	}
	rawURL, ok := node["url"].(string)
	if !ok || !isValidSafeHTTPSURL(rawURL) {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/url", "link url must be a safe https:// URL without credentials")
	}
	rel, ok := node["rel"].(string)
	if !ok {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/rel", "link rel must be noopener noreferrer or noreferrer")
	}
	if _, allowed := allowedLinkRels[rel]; !allowed {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/rel", "link rel must be noopener noreferrer or noreferrer")
	}
	target, targetExists := node["target"]
	if !targetExists {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/target", "link target must be _blank or null")
	}
	if target != nil {
		if tStr, ok := target.(string); !ok || tStr != "_blank" {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/target", "link target must be _blank or null")
		}
	}
	if titleVal, hasTitle := node["title"]; hasTitle && titleVal != nil {
		title, ok := titleVal.(string)
		if !ok || len(title) == 0 || utf8.RuneCountInString(title) > maxLinkTitleCodePoints || !hasNonWhitespace(title) || forbiddenExprPattern.MatchString(title) {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/title", "invalid link title")
		}
	}
	children, ok := node["children"].([]any)
	if !ok || len(children) == 0 {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/children", "link must contain at least one child")
	}
	for i, rawChild := range children {
		childPtr := fmt.Sprintf("%s/children/%d", ptr, i)
		child, ok := rawChild.(map[string]any)
		if !ok {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeUnsupportedLexicalNode, childPtr, "link children must be text or dynamic-field nodes")
		}
		switch child["type"] {
		case "text":
			if err := validateTextNode(child, childPtr); err != nil {
				return err
			}
		case "dynamic-field":
			if err := validateDynamicFieldNode(child, childPtr); err != nil {
				return err
			}
		default:
			return newPointerProblem(http.StatusUnprocessableEntity, CodeUnsupportedLexicalNode, childPtr, "link children must be text or dynamic-field nodes")
		}
	}
	if len(children) > maxLinkChildren {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/children", "link exceeds maximum children")
	}
	if err := validateExtraKeys(node, lexicalLinkKeys, ptr); err != nil {
		return err
	}
	return validateContiguousLiteralRuns(children, ptr)
}

// validateContiguousLiteralRuns detects split 2-character expression delimiters across adjacent
// text nodes and inline link boundaries without interpolating dynamic-field values.
func validateContiguousLiteralRuns(children []any, ptr string) *ProblemError {
	var prevLastRune rune
	hasPrev := false
	var walk func(nodes []any) *ProblemError
	walk = func(nodes []any) *ProblemError {
		for _, raw := range nodes {
			node, ok := raw.(map[string]any)
			if !ok {
				hasPrev = false
				continue
			}
			switch node["type"] {
			case "text":
				text, ok := node["text"].(string)
				if !ok || text == "" {
					hasPrev = false
					continue
				}
				firstRune, _ := utf8.DecodeRuneInString(text)
				if hasPrev && forbiddenExprPattern.MatchString(string([]rune{prevLastRune, firstRune})) {
					return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, ptr+"/children", "split template expression across inline nodes is forbidden")
				}
				lastRune, _ := utf8.DecodeLastRuneInString(text)
				prevLastRune = lastRune
				hasPrev = true
			case "link":
				if nested, ok := node["children"].([]any); ok {
					if err := walk(nested); err != nil {
						return err
					}
				}
			default:
				hasPrev = false
			}
		}
		return nil
	}
	return walk(children)
}

// FormatDynamicFieldValues computes the five authoritative resolved dynamic field display strings.
func FormatDynamicFieldValues(source DynamicFieldSource) (ResolvedFieldValues, error) {
	basePriceStr, err := FormatMoney(source.BasePrice)
	if err != nil {
		return ResolvedFieldValues{}, err
	}
	turnaroundUnit := "Working Days"
	if source.BaseEstimatedTurnaroundWorkingDays == 1 {
		turnaroundUnit = "Working Day"
	}
	return ResolvedFieldValues{
		ServiceName:                    source.ServiceName,
		BasePrice:                      basePriceStr,
		EstimatedTurnaroundWorkingDays: fmt.Sprintf("%d %s", source.BaseEstimatedTurnaroundWorkingDays, turnaroundUnit),
		IncludedRevisionCount:          strconv.Itoa(source.IncludedRevisionCount),
		PublicDesignerName:             source.PublicDesignerName,
	}, nil
}

// ResolveLexicalDocument resolves a validated Lexical terms document against actual candidate
// Service and Workspace values and verifies the resulting renderedPlainText bounds.
func ResolveLexicalDocument(
	raw json.RawMessage,
	serviceRevision int64,
	source DynamicFieldSource,
	sourcePolicyRef pricing.ServicePolicySourceRef,
	basePtr string,
) (ResolvedLexicalTermsDocument, *ProblemError) {
	fieldValues, err := FormatDynamicFieldValues(source)
	if err != nil {
		return ResolvedLexicalTermsDocument{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/root", err.Error())
	}
	val, err := decodeRawJSONValue(raw)
	if err != nil {
		return ResolvedLexicalTermsDocument{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/root", "invalid Lexical terms JSON")
	}
	doc, ok := val.(map[string]any)
	if !ok {
		return ResolvedLexicalTermsDocument{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/root", "Lexical terms document must be an object")
	}
	root, ok := doc["root"].(map[string]any)
	if !ok {
		return ResolvedLexicalTermsDocument{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/root", "root node is required")
	}
	children, ok := root["children"].([]any)
	if !ok {
		return ResolvedLexicalTermsDocument{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/root/children", "root children are required")
	}

	valueMap := map[string]string{
		"serviceName":                    fieldValues.ServiceName,
		"basePrice":                      fieldValues.BasePrice,
		"estimatedTurnaroundWorkingDays": fieldValues.EstimatedTurnaroundWorkingDays,
		"includedRevisionCount":          fieldValues.IncludedRevisionCount,
		"publicDesignerName":             fieldValues.PublicDesignerName,
	}

	resolvedBlocks := make([]any, 0, len(children))
	blockTexts := make([]string, 0, len(children))
	for _, rawBlock := range children {
		blockMap, ok := rawBlock.(map[string]any)
		if !ok {
			return ResolvedLexicalTermsDocument{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/root/children", "Lexical block node must be an object")
		}
		resNode, resText := resolveBlockNode(blockMap, valueMap)
		resolvedBlocks = append(resolvedBlocks, resNode)
		blockTexts = append(blockTexts, resText)
	}
	renderedPlainText := strings.Join(blockTexts, "\n\n")
	if strings.TrimSpace(renderedPlainText) == "" || utf8.RuneCountInString(renderedPlainText) > maxRenderedPlainTextPoints {
		return ResolvedLexicalTermsDocument{}, newPointerProblem(
			http.StatusUnprocessableEntity,
			CodeInvalidTermsDocument,
			basePtr+"/root",
			"resolved terms plain text must be non-blank and at most 40000 Unicode code points",
		)
	}

	resolvedRoot := cloneShallowMap(root)
	resolvedRoot["children"] = resolvedBlocks
	rootBytes, err := json.Marshal(resolvedRoot)
	if err != nil {
		return ResolvedLexicalTermsDocument{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/root", "failed to serialize resolved Lexical root")
	}

	return ResolvedLexicalTermsDocument{
		SchemaVersion:       lexicalSchemaVersion,
		Editor:              lexicalEditorName,
		SourcePolicyRef:     sourcePolicyRef,
		ServiceRevision:     serviceRevision,
		ResolvedFieldValues: fieldValues,
		RenderedPlainText:   renderedPlainText,
		Root:                json.RawMessage(rootBytes),
	}, nil
}

// ProjectPublicResolvedTerms strips sourcePolicyRef from an authorized resolved terms document.
func ProjectPublicResolvedTerms(doc ResolvedLexicalTermsDocument) PublicResolvedLexicalTermsDocument {
	return PublicResolvedLexicalTermsDocument{
		SchemaVersion:       doc.SchemaVersion,
		Editor:              doc.Editor,
		ServiceRevision:     doc.ServiceRevision,
		ResolvedFieldValues: doc.ResolvedFieldValues,
		RenderedPlainText:   doc.RenderedPlainText,
		Root:                append(json.RawMessage(nil), doc.Root...),
	}
}

func renderRootPlainText(children []any, values map[string]string) string {
	parts := make([]string, 0, len(children))
	for _, rawBlock := range children {
		if blockMap, ok := rawBlock.(map[string]any); ok {
			_, text := resolveBlockNode(blockMap, values)
			parts = append(parts, text)
		}
	}
	return strings.Join(parts, "\n\n")
}

func resolveBlockNode(block map[string]any, values map[string]string) (map[string]any, string) {
	nodeType, _ := block["type"].(string)
	if nodeType == "paragraph" || nodeType == "heading" {
		children, _ := block["children"].([]any)
		nodes, text := resolveInlineSequence(children, values)
		out := cloneShallowMap(block)
		out["children"] = nodes
		return out, text
	}
	children, _ := block["children"].([]any)
	listType, _ := block["listType"].(string)
	start, _ := asJSONInt64(block["start"])
	items := make([]any, 0, len(children))
	lines := make([]string, 0, len(children))
	for i, rawItem := range children {
		itemMap, ok := rawItem.(map[string]any)
		if !ok {
			continue
		}
		itemChildren, _ := itemMap["children"].([]any)
		nodes, text := resolveInlineSequence(itemChildren, values)
		itemOut := cloneShallowMap(itemMap)
		itemOut["children"] = nodes
		items = append(items, itemOut)
		if listType == "number" {
			lines = append(lines, fmt.Sprintf("%d. %s", start+int64(i), text))
		} else {
			lines = append(lines, "- "+text)
		}
	}
	out := cloneShallowMap(block)
	out["children"] = items
	return out, strings.Join(lines, "\n")
}

func resolveInlineSequence(children []any, values map[string]string) ([]any, string) {
	nodes := make([]any, 0, len(children))
	var b strings.Builder
	for _, rawChild := range children {
		childMap, ok := rawChild.(map[string]any)
		if !ok {
			continue
		}
		node, text := resolveInlineNode(childMap, values)
		nodes = append(nodes, node)
		b.WriteString(text)
	}
	return nodes, b.String()
}

func resolveInlineNode(node map[string]any, values map[string]string) (map[string]any, string) {
	switch node["type"] {
	case "text":
		text, _ := node["text"].(string)
		return cloneShallowMap(node), text
	case "linebreak":
		return cloneShallowMap(node), "\n"
	case "dynamic-field":
		field, _ := node["field"].(string)
		rendered := values[field]
		return map[string]any{
			"type":         "resolved-dynamic-field",
			"version":      1,
			"field":        field,
			"renderedText": rendered,
		}, rendered
	default:
		// link
		children, _ := node["children"].([]any)
		resolvedChildren, text := resolveInlineSequence(children, values)
		out := cloneShallowMap(node)
		out["children"] = resolvedChildren
		return out, text
	}
}

func cloneShallowMap(src map[string]any) map[string]any {
	out := make(map[string]any, len(src))
	for k, v := range src {
		out[k] = v
	}
	return out
}
