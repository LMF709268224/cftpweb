package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/casdoor/casdoor-go-sdk/casdoorsdk"
)

func TestCasdoorProfileResponsePreservesReasonForMapping(t *testing.T) {
	reason := `Field 'name' contains forbidden characters: "/?:#&%=+;"`
	for _, scenario := range []struct {
		name        string
		status      int
		body        string
		wantReason  string
		wantUpdated bool
	}{
		{"rejected", 200, "", reason, false},
		{"updated", 200, `{"status":"ok","data":"Affected"}`, "", true},
		{"not affected", 200, `{"status":"ok","data":"Unaffected"}`, "", false},
		{"missing status", 200, `{"data":"Affected"}`, "", false},
		{"malformed", 200, `not JSON`, "", false},
		{"upstream HTTP failure", 500, `internal request credentials must not be exposed`, "", false},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "POST" || r.URL.Path != "/api/update-user" || r.URL.Query().Get("id") != "org/member+5@example.com" {
					t.Errorf("unexpected update request: %s %s", r.Method, r.URL)
				}
				clientID, secret, ok := r.BasicAuth()
				if !ok || clientID != "client" || secret != "secret" {
					t.Error("missing SDK authentication")
				}
				var user casdoorsdk.User
				if err := json.NewDecoder(r.Body).Decode(&user); err != nil {
					t.Error(err)
				}
				if user.Name != "member+5@example.com" || user.Properties["other"] != "preserved" {
					t.Error("user data changed")
				}
				w.WriteHeader(scenario.status)
				if scenario.body == "" {
					_ = json.NewEncoder(w).Encode(map[string]string{"status": "error", "msg": reason})
				} else {
					_, _ = w.Write([]byte(scenario.body))
				}
			}))
			defer server.Close()
			casdoorsdk.InitConfig(server.URL, "client", "secret", "", "org", "app")
			updated, err := (casdoorProfileUserStore{}).UpdateUser(&casdoorsdk.User{Owner: "org", Name: "member+5@example.com", Properties: map[string]string{"other": "preserved"}})
			if updated != scenario.wantUpdated {
				t.Fatalf("updated = %v, error = %v", updated, err)
			}
			if scenario.wantUpdated {
				return
			}
			recorder := httptest.NewRecorder()
			WriteCasdoorError(recorder, http.StatusInternalServerError, "UpdateUser", err)
			response := decodeAPIResponse(t, recorder)
			wantCode := ErrorCode("CASDOOR_UNMAPPED")
			if scenario.name == "rejected" {
				wantCode = "CASDOOR_NAME_FORBIDDEN"
			}
			if scenario.name == "not affected" || scenario.name == "missing status" || scenario.name == "malformed" {
				wantCode = "UPSTREAM_RESPONSE_INVALID"
			}
			if response.ErrorCode != wantCode {
				t.Fatalf("code = %s, want %s", response.ErrorCode, wantCode)
			}
			if strings.Contains(response.Message, "/?:#&%") || strings.Contains(response.Message, "credentials") {
				t.Fatal("raw upstream detail exposed")
			}

		})
	}
}

func TestProfileAndLanguageErrorsUseServiceCodes(t *testing.T) {
	for _, operation := range []string{"profile", "language"} {
		for _, scenario := range []struct {
			reason string
			code   ErrorCode
		}{
			{"Identity type cannot be empty", "CASDOOR_IDENTITY_TYPE_REQUIRED"},
			{"证件号码后四位不能为空", "CASDOOR_ID_LAST4_REQUIRED"},
			{"Field 'name' contains forbidden characters: % +", "CASDOOR_UNMAPPED"},
		} {
			t.Run(operation+"/"+string(scenario.code), func(t *testing.T) {
				store := &fakeProfileUserStore{current: &casdoorsdk.User{Owner: "org", Name: "candidate"}, updateError: casdoorProfileRejection{message: scenario.reason}}
				handler := &Handler{profileUsers: store}
				recorder := httptest.NewRecorder()
				wantStatus := http.StatusInternalServerError
				if operation == "language" {
					handler.UpdateUserLanguage(recorder, updateProfileRequest(`{"language":"en"}`))
					wantStatus = http.StatusBadGateway
				} else {
					handler.UpdateUserProfile(recorder, updateProfileRequest(`{}`))
				}
				if scenario.code != "CASDOOR_UNMAPPED" {
					wantStatus = http.StatusBadRequest
				}
				response := assertHandlerAPIError(t, recorder, wantStatus, scenario.code)
				if response.Message == scenario.reason && scenario.code == "CASDOOR_UNMAPPED" {
					t.Fatalf("reason lost: %q", response.Message)
				}
				if strings.Contains(recorder.Body.String(), "Affected") {
					t.Fatal("error reported success")
				}
			})
		}
	}
}
