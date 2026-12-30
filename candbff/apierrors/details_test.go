package apierrors

import (
	"strings"
	"testing"
)

func TestValidationDetailsKeepFieldsAndLimitsWithoutValues(t *testing.T) {
	for _, tc := range []struct {
		source, method, status, text, zh, en string
	}{
		{"casdoor", "UpdateUser", "error", `The value "private-value" for account field "LastName" doesn't match the account item regex`, "姓", "Last name"},
		{"casdoor", "UpdateUser", "error", `值 "private-value"在账户信息字段"Phone" 中与应用的账户项正则表达式不匹配`, "联系电话", "Contact phone"},
		{"gcc", "GetUnitDetail", "InvalidArgument", `field "unit_ulid" is required but was empty`, "课程单元编号", "Course unit ID"},
		{"candbff", "INVALID_REQUEST", "", `field 'app_id' is required`, "申请编号", "Application ID"},
		{"candbff", "INVALID_REQUEST", "", `files[0].purpose is required`, "files[0].purpose", "files[0].purpose"},
		{"candbff", "INVALID_REQUEST", "", `first_name must be at most 20 characters`, "20", "20"},
	} {
		e, ok := Match(tc.source, tc.method, tc.status, tc.text)
		if !ok {
			t.Fatalf("unmatched: %+v", tc)
		}
		for _, language := range []string{"zh", "en"} {
			want := tc.en
			if language == "zh" {
				want = tc.zh
			}
			message := e.Message(language)
			if !strings.Contains(message, want) || strings.Contains(message, "private-value") || strings.Contains(message, "{{") {
				t.Fatalf("incorrect details: %s", message)
			}
		}
		// Matching one request must not alter a later request's registered message.
		registered, _ := LookupCode(e.Code)
		if registered.matchedText != "" {
			t.Fatal("shared registry mutated")
		}
	}
}

func TestDynamicLengthAndNestedErrors(t *testing.T) {
	for _, e := range Entries {
		if e.Template == "%s must be at most %d characters" {
			matched, ok := Match(e.Source, e.Methods[0], e.Status, "last_name must be at most 37 characters")
			if !ok || !strings.Contains(matched.Message("zh"), "姓") || !strings.Contains(matched.Message("en"), "37") {
				t.Fatal("lost length details", matched)
			}
		}
		if strings.Contains(e.Template, "%v") {
			if strings.Contains(e.Message("zh"), "服务内部处理失败") {
				t.Fatalf("generic known operation: %d", e.Code)
			}
		}
	}
	e, ok := Match("gcc", "GetUnitDetail", "Internal", "get unit: password=private-value")
	if !ok || strings.Contains(e.Message("en"), "private-value") {
		t.Fatal("nested internal error exposed")
	}
	if _, ok := Match("casdoor", "SetPassword", "error", `The value "secret" for account field "LastName" doesn't match the account item regex`); ok {
		t.Fatal("wrong operation matched")
	}
}

func TestUnknownFieldAndUnknownErrorAreNotGuessed(t *testing.T) {
	e, ok := Match("casdoor", "UpdateUser", "error", `The value "secret" for account field "customField" doesn't match the account item regex`)
	if !ok || !strings.Contains(e.Message("zh"), "customField") || strings.Contains(e.Message("zh"), "secret") {
		t.Fatal("unknown field lost or value exposed")
	}
	if _, ok := Match("casdoor", "UpdateUser", "error", "unrecognized profile failure with LastName"); ok {
		t.Fatal("guessed cause from keyword")
	}
}
