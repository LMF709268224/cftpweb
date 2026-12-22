package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/casdoor/casdoor-go-sdk/casdoorsdk"
)

func TestGetUserMeIdentityDocument(t *testing.T) {
	for _, test := range []struct {
		name  string
		user  *casdoorsdk.User
		kind  string
		last4 string
	}{
		{"saved", &casdoorsdk.User{IdCardType: "passport", IdCard: "full-id-must-not-be-returned", Properties: map[string]string{userPropIDCardLast4: "0123"}}, "passport", "0123"},
		{"alphanumeric", &casdoorsdk.User{IdCardType: "passport", Properties: map[string]string{userPropIDCardLast4: "0a7X"}}, "passport", "0a7X"},
		{"old user", &casdoorsdk.User{IdCard: "full-id-must-not-be-returned"}, "", ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			h := &Handler{profileUsers: &fakeProfileUserStore{current: test.user}}
			response := httptest.NewRecorder()
			h.GetUserMe(response, updateProfileRequest(`{}`))
			var result struct {
				Data map[string]json.RawMessage `json:"data"`
			}
			if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &result) != nil {
				t.Fatalf("unexpected response: %d %s", response.Code, response.Body.String())
			}
			for key, expected := range map[string]string{"id_card_type": test.kind, "id_card_last4": test.last4} {
				var actual string
				if json.Unmarshal(result.Data[key], &actual) != nil || actual != expected {
					t.Errorf("%s = %s, want %q", key, result.Data[key], expected)
				}
			}
			if strings.Contains(response.Body.String(), "full-id-must-not-be-returned") {
				t.Fatal("full ID number leaked into profile response")
			}
		})
	}
}

func TestUpdateUserProfileIdentityDocumentPreservesOtherProperties(t *testing.T) {
	store := &fakeProfileUserStore{current: &casdoorsdk.User{
		IdCardType: "passport", IdCard: "existing-full-id", SignupApplication: "original-app",
		Properties: map[string]string{userPropIDCardLast4: "1234", "unrelated": "keep", userPropProfileX: "https://x.com/test"},
	}}
	h := &Handler{profileUsers: store}
	response := httptest.NewRecorder()
	h.UpdateUserProfile(response, updateProfileRequest(`{"id_card_type":"id_card","id_card_last4":"0123"}`))
	if response.Code != http.StatusOK || store.updateCalls != 1 {
		t.Fatalf("unexpected response: %d %s", response.Code, response.Body.String())
	}
	if store.current.IdCardType != "id_card" || store.current.Properties[userPropIDCardLast4] != "0123" {
		t.Fatal("identity fields were not saved as exact strings")
	}
	if store.current.IdCard != "existing-full-id" || store.current.SignupApplication != "original-app" || store.current.Properties["unrelated"] != "keep" || store.current.Properties[userPropProfileX] != "https://x.com/test" {
		t.Fatal("other Casdoor fields or properties were overwritten")
	}
}

func TestUpdateUserProfileIdentityDocumentOmissionAndLegacyValues(t *testing.T) {
	for _, body := range []string{
		`{"first_name":"Updated"}`,
		`{"first_name":"Updated","id_card_type":"legacy-type","id_card_last4":"legacy"}`,
	} {
		store := &fakeProfileUserStore{current: &casdoorsdk.User{IdCardType: "legacy-type", Properties: map[string]string{userPropIDCardLast4: "legacy"}}}
		response := httptest.NewRecorder()
		(&Handler{profileUsers: store}).UpdateUserProfile(response, updateProfileRequest(body))
		if response.Code != http.StatusOK || store.current.IdCardType != "legacy-type" || store.current.Properties[userPropIDCardLast4] != "legacy" {
			t.Fatalf("unchanged legacy values were rejected or modified: %d %s", response.Code, response.Body.String())
		}
	}
}

func TestUpdateUserProfileIdentityDocumentRejectsInvalidChanges(t *testing.T) {
	for _, body := range []string{
		`{"id_card_type":"Passport"}`, `{"id_card_type":"护照"}`, `{"id_card_type":"other"}`,
		`{"id_card_last4":"12X"}`, `{"id_card_last4":"1234X"}`, `{"id_card_last4":"12-X"}`,
		`{"id_card_last4":"１２３４"}`, `{"id_card_last4":" 0123 "}`, `{"id_card_last4":1234}`,
		`{"id_card_last4":"ＡＢＣＤ"}`, `{"id_card_last4":"12éX"}`, `{"id_card_last4":"123X\n"}`,
	} {
		t.Run(body, func(t *testing.T) {
			store := &fakeProfileUserStore{current: &casdoorsdk.User{}}
			response := httptest.NewRecorder()
			(&Handler{profileUsers: store}).UpdateUserProfile(response, updateProfileRequest(body))
			if response.Code != http.StatusBadRequest || store.updateCalls != 0 {
				t.Fatalf("invalid value reached Casdoor: %d %s", response.Code, response.Body.String())
			}
		})
	}
}

func TestUpdateUserProfileIdentityDocumentAlphanumeric(t *testing.T) {
	for _, kind := range []string{"passport", "id_card"} {
		for _, last4 := range []string{"0123", "006H", "123X", "0a7X", "aBcD"} {
			t.Run(kind+"/"+last4, func(t *testing.T) {
				store := &fakeProfileUserStore{current: &casdoorsdk.User{Properties: map[string]string{"unrelated": "keep"}}}
				body, err := json.Marshal(map[string]string{"id_card_type": kind, "id_card_last4": last4})
				if err != nil {
					t.Fatal(err)
				}
				response := httptest.NewRecorder()
				(&Handler{profileUsers: store}).UpdateUserProfile(response, updateProfileRequest(string(body)))
				if response.Code != http.StatusOK || store.updateCalls != 1 {
					t.Fatalf("valid identity suffix rejected: %d %s", response.Code, response.Body.String())
				}
				if store.current.IdCardType != kind || store.current.Properties[userPropIDCardLast4] != last4 || store.current.Properties["unrelated"] != "keep" {
					t.Fatal("identity values or unrelated properties changed")
				}
			})
		}
	}
}

func TestUpdateUserProfileIdentityDocumentExplicitClear(t *testing.T) {
	store := &fakeProfileUserStore{current: &casdoorsdk.User{IdCardType: "passport", Properties: map[string]string{userPropIDCardLast4: "0123", "unrelated": "keep"}}}
	response := httptest.NewRecorder()
	(&Handler{profileUsers: store}).UpdateUserProfile(response, updateProfileRequest(`{"id_card_type":"","id_card_last4":""}`))
	if response.Code != http.StatusOK || store.current.IdCardType != "" || store.current.Properties[userPropIDCardLast4] != "" || store.current.Properties["unrelated"] != "keep" {
		t.Fatalf("explicit clearing failed: %d %s", response.Code, response.Body.String())
	}
}

type rejectingIdentityStore struct {
	*fakeProfileUserStore
	err error
}

func (store *rejectingIdentityStore) UpdateUser(*casdoorsdk.User) (bool, error) {
	return false, store.err
}

func TestUpdateUserProfileIdentityDocumentCasdoorErrors(t *testing.T) {
	for message, code := range map[string]ErrorCode{
		"Please select a configured identity type":                         "CASDOOR_IDENTITY_TYPE_INVALID",
		"Identity type cannot be empty":                                    "CASDOOR_IDENTITY_TYPE_REQUIRED",
		"Last 4 characters of ID must contain exactly 4 letters or digits": "CASDOOR_ID_LAST4_INVALID",
		"证件号码后四位必须为 4 位英文字母或数字":                                            "CASDOOR_ID_LAST4_INVALID",
		"Last 4 characters of ID cannot be empty":                          "CASDOOR_ID_LAST4_REQUIRED",
		"证件号码后四位不能为空":                                                      "CASDOOR_ID_LAST4_REQUIRED",
	} {
		t.Run(message, func(t *testing.T) {
			store := &rejectingIdentityStore{fakeProfileUserStore: &fakeProfileUserStore{current: &casdoorsdk.User{}}, err: errors.New(message)}
			response := httptest.NewRecorder()
			(&Handler{profileUsers: store}).UpdateUserProfile(response, updateProfileRequest(`{"id_card_type":"passport"}`))
			if response.Code != http.StatusBadRequest || decodeAPIResponse(t, response).ErrorCode != code {
				t.Fatalf("Casdoor rejection lost: %d %s", response.Code, response.Body.String())
			}
		})
	}
}
