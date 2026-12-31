package handler

import (
	"candbff/apierrors"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/casdoor/casdoor-go-sdk/casdoorsdk"
)

func TestPasswordComplexityErrorsHaveSpecificBilingualResponses(t *testing.T) {
	cases := []struct {
		code   int
		en, zh string
	}{
		{120170, "The password must have at least 6 characters", "密码必须至少包含6个字符"},
		{120171, "The password must have at least 8 characters", "密码必须至少包含8个字符"},
		{120172, "The password must contain at least one uppercase letter, one lowercase letter and one digit", "密码必须包含至少一个大写字母、一个小写字母和一个数字"},
		{120173, "The password must contain at least one special character", "密码必须包含至少一个特殊字符"},
		{120174, "The password must not contain any repeated characters", "密码不能包含任何重复字符"},
	}
	for _, tc := range cases {
		for _, upstream := range []string{tc.en, tc.zh} {
			for _, lang := range []string{"en", "zh"} {
				w := httptest.NewRecorder()
				w.Header().Set("Content-Language", lang)
				WriteCasdoorError(w, 400, "SetPassword", errors.New(upstream))
				var response struct {
					ErrorCode int    `json:"error_code"`
					Message   string `json:"message"`
				}
				if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
					t.Fatal(err)
				}
				word := "new password"
				if lang == "zh" {
					word = "新密码"
				}
				if w.Code != 400 || response.ErrorCode != tc.code || !strings.Contains(response.Message, word) {
					t.Fatal(w.Body.String())
				}
			}
			if _, matched := apierrors.Match("casdoor", "UpdateUser", "error", upstream); matched {
				t.Fatal("password rule leaked into another method")
			}
		}
	}
	if _, matched := apierrors.Match("casdoor", "SetPassword", "error", "custom uppercase password restriction"); matched {
		t.Fatal("unknown rule must not be guessed")
	}
}

func TestOrganizationConfigExposesPasswordOptionsWithoutSecrets(t *testing.T) {
	for _, value := range []string{`["AtLeast8","Aa123"]`, `[]`, `null`, `["FutureRule"]`} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/api/get-organization" {
				t.Errorf("unexpected path: %s", r.URL.Path)
			}
			_, _ = w.Write([]byte(`{"status":"ok","data":{"owner":"admin","name":"org","countryCodes":["SG"],"passwordOptions":` + value + `,"masterPassword":"private-secret"}}`))
		}))
		casdoorsdk.InitConfig(server.URL, "client", "secret", "", "org", "app")
		w := httptest.NewRecorder()
		(&Handler{CasdoorOrgName: "org"}).GetOrganizationConfig(w, httptest.NewRequest("GET", "/api/public/config/organization", nil))
		server.Close()
		var envelope struct {
			Data map[string]json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		if w.Code != 200 || string(envelope.Data["password_options"]) != value || len(envelope.Data) != 2 || strings.Contains(w.Body.String(), "private-secret") {
			t.Fatal(w.Body.String())
		}
	}
}
