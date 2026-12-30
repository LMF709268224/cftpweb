package apierrors

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

// Only field identifiers and numeric limits from reviewed validation templates
// are public. Submitted values, nested errors and regex configuration stay private.
type detailCatalog struct {
	Fields        map[string]string `json:"fields"`
	Required      string            `json:"required"`
	TooLong       string            `json:"tooLong"`
	InvalidID     string            `json:"invalidID"`
	Date          string            `json:"date"`
	AccountFormat string            `json:"accountFormat"`
	InvalidJSON   string            `json:"invalidJSON"`
}

func loadDetails(data []byte) detailCatalog {
	var catalog struct {
		Details detailCatalog `json:"_details"`
	}
	if err := json.Unmarshal(data, &catalog); err != nil {
		panic(err)
	}
	d := catalog.Details
	for _, value := range []string{d.Required, d.TooLong, d.InvalidID, d.Date, d.AccountFormat, d.InvalidJSON} {
		if strings.TrimSpace(value) == "" || strings.ContainsRune(value, '\uFFFD') {
			panic("invalid error detail translation")
		}
	}
	for key, value := range d.Fields {
		if key == "" || strings.TrimSpace(value) == "" || strings.ContainsRune(value, '\uFFFD') {
			panic("invalid error field translation")
		}
	}
	return d
}

var requiredField = regexp.MustCompile(`\A(?:gcc: )?(?:field )?["']?([A-Za-z][A-Za-z0-9_.\[\] ]{0,79})["']? (?:is required(?: but was empty)?|must be not empty)\z`)
var jsonField = regexp.MustCompile(`\Afield "([A-Za-z][A-Za-z0-9_.\[\]]{0,79})" is not valid JSON: (?s:.*)\z`)
var lengthField = regexp.MustCompile(`\A(?:field )?["']?([A-Za-z][A-Za-z0-9_. ]{0,79})["']? (?:must be at most|exceeds maximum length of) ([0-9]{1,6}) characters\z`)
var idField = regexp.MustCompile(`\A(?:field )?["']?([A-Za-z][A-Za-z0-9_. ]{0,79})["']? must be a valid ULID(?: when provided)?\z`)
var dateField = regexp.MustCompile(`\Afield ["']([A-Za-z][A-Za-z0-9_. ]{0,79})["'] must use YYYY-MM-DD format\z`)
var accountField = regexp.MustCompile(`\A(?:The value "[^\r\n]*" for account field "([A-Za-z][A-Za-z0-9_. ]{0,79})" doesn't match the account item regex|值 "[^\r\n]*"在账户信息字段"([A-Za-z][A-Za-z0-9_. ]{0,79})" 中与应用的账户项正则表达式不匹配)\z`)

func (e Entry) withDetails(base string, d detailCatalog) string {
	if e.matchedText == "" {
		return base
	}
	var match []string
	var message string
	switch e.Template {
	case `%s must be at most %d characters`, `field %q exceeds maximum length of 64 characters`:
		match, message = lengthField.FindStringSubmatch(e.matchedText), d.TooLong
	case `field %q is required but was empty`, `gcc: field %q is required but was empty`, `field %q is required`, `%s is required`, `field %q must be not empty`:
		match, message = requiredField.FindStringSubmatch(e.matchedText), d.Required
	case `%s must be a valid ULID`, `field %q must be a valid ULID`, `field %q must be a valid ULID when provided`:
		match, message = idField.FindStringSubmatch(e.matchedText), d.InvalidID
	case `field %q must use YYYY-MM-DD format`:
		match, message = dateField.FindStringSubmatch(e.matchedText), d.Date
	case `field %q is not valid JSON: %v`:
		match, message = jsonField.FindStringSubmatch(e.matchedText), d.InvalidJSON
	case `The value "%s" for account field "%s" doesn't match the account item regex`:
		match, message = accountField.FindStringSubmatch(e.matchedText), d.AccountFormat
		if len(match) == 3 && match[1] == "" {
			match[1] = match[2]
		}
	default:
		return base
	}
	if len(match) < 2 {
		return base
	}
	field := match[1]
	key := strings.ToLower(strings.NewReplacer("_", "", " ", "", ".", "").Replace(field))
	if label, ok := d.Fields[key]; ok {
		field = label
	}
	message = strings.ReplaceAll(message, "{{field}}", field)
	if strings.Contains(message, "{{limit}}") {
		if len(match) < 3 {
			return base
		}
		message = strings.ReplaceAll(message, "{{limit}}", match[2])
	}
	return message
}

func validateDetailLanguages() {
	if len(chineseDetails.Fields) != len(englishDetails.Fields) {
		panic("error field translation sets differ")
	}
	for key := range chineseDetails.Fields {
		if _, ok := englishDetails.Fields[key]; !ok {
			panic(fmt.Sprintf("missing English error field: %s", key))
		}
	}
}
