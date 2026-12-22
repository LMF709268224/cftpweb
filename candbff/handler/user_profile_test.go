package handler

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/casdoor/casdoor-go-sdk/casdoorsdk"
)

type fakeProfileUserStore struct {
	current          *casdoorsdk.User
	emailUser        *casdoorsdk.User
	phoneUser        *casdoorsdk.User
	phoneLookupError error
	lookupPhone      string
	phoneLookupCalls int
	updateCalls      int
	updateError      error
	avatarUploads    int
}

func (store *fakeProfileUserStore) GetUser(string) (*casdoorsdk.User, error) {
	return store.current, nil
}

func (store *fakeProfileUserStore) GetUserByEmail(string) (*casdoorsdk.User, error) {
	return store.emailUser, nil
}

func (store *fakeProfileUserStore) GetUserByPhone(phone string) (*casdoorsdk.User, error) {
	store.phoneLookupCalls++
	store.lookupPhone = phone
	return store.phoneUser, store.phoneLookupError
}

func (store *fakeProfileUserStore) UpdateUser(*casdoorsdk.User) (bool, error) {
	store.updateCalls++
	if store.updateError != nil {
		return false, store.updateError
	}
	return true, nil
}

func (store *fakeProfileUserStore) UploadResource(_, _, _, _ string, _ []byte) (string, string, error) {
	store.avatarUploads++
	return "https://example.com/avatar.png", "avatar.png", nil
}

func updateProfileRequest(body string) *http.Request {
	req := httptest.NewRequest(http.MethodPut, "/api/user/profile", strings.NewReader(body))
	ctx := WithCandidate(req.Context(), "candidate-ulid", "candidate@example.com", "candidate", "token")
	return req.WithContext(ctx)
}

func TestRegistrationProfilePreservesUnsubmittedDetails(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		clear      bool
	}{
		{"omitted", `{"first_name":"Updated","last_name":"Candidate"}`, false},
		{"explicit empty", `{"first_name":"Updated","last_name":"Candidate","affiliation":"","title":"","bio":"","education":""}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			user := &casdoorsdk.User{Owner: "gfi", Name: "candidate", Affiliation: "Employer", Title: "Engineer", Bio: "My bio", Education: "Degree", Email: "verified@example.test", Properties: map[string]string{"profile_linkedin": "https://www.linkedin.com/in/candidate"}}
			store := &fakeProfileUserStore{current: user}
			h := &Handler{profileUsers: store}
			response := httptest.NewRecorder()
			h.UpdateUserProfile(response, updateProfileRequest(tc.body))
			if response.Code != http.StatusOK || store.updateCalls != 1 {
				t.Fatalf("profile update failed: %d %s", response.Code, response.Body.String())
			}
			if user.FirstName != "Updated" || user.Email != "verified@example.test" {
				t.Fatal("edited name or verified email changed incorrectly")
			}
			if tc.clear {
				if user.Affiliation != "" || user.Title != "" || user.Bio != "" || user.Education != "" {
					t.Fatal("explicit clearing was ignored")
				}
			} else if user.Affiliation != "Employer" || user.Title != "Engineer" || user.Bio != "My bio" || user.Education != "Degree" {
				t.Fatal("registration erased unsubmitted profile details")
			}
		})
	}
}

func TestUpdateUserProfileRejectsPhoneUsedByAnotherAccount(t *testing.T) {
	store := &fakeProfileUserStore{
		current:   &casdoorsdk.User{Owner: "gfi", Name: "candidate", Phone: "+6580000000"},
		phoneUser: &casdoorsdk.User{Owner: "gfi", Name: "another-candidate", Phone: "+6591234567"},
	}
	handler := &Handler{profileUsers: store}
	recorder := httptest.NewRecorder()

	handler.UpdateUserProfile(recorder, updateProfileRequest(`{"phone":"+65 9123-4567"}`))

	if recorder.Code != http.StatusConflict {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	if decodeAPIResponse(t, recorder).ErrorCode != ErrPhoneAlreadyInUse {
		t.Fatalf("body = %s", recorder.Body.String())
	}
	if store.lookupPhone != "+6591234567" {
		t.Fatalf("lookup phone = %q", store.lookupPhone)
	}
	if store.updateCalls != 0 {
		t.Fatalf("update calls = %d", store.updateCalls)
	}
}

func TestUpdateUserProfileAllowsPhoneOwnedByCurrentAccount(t *testing.T) {
	store := &fakeProfileUserStore{
		current:   &casdoorsdk.User{Owner: "gfi", Name: "candidate", Phone: "+6580000000"},
		phoneUser: &casdoorsdk.User{Owner: "gfi", Name: "candidate", Phone: "+6591234567"},
	}
	handler := &Handler{profileUsers: store}
	recorder := httptest.NewRecorder()

	handler.UpdateUserProfile(recorder, updateProfileRequest(`{"phone":"+65 9123-4567"}`))

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	if store.updateCalls != 1 {
		t.Fatalf("update calls = %d", store.updateCalls)
	}
}

func TestUpdateUserProfileDoesNotSaveWhenPhoneLookupFails(t *testing.T) {
	store := &fakeProfileUserStore{
		current:          &casdoorsdk.User{Owner: "gfi", Name: "candidate", Phone: "+6580000000"},
		phoneLookupError: errors.New("casdoor unavailable"),
	}
	handler := &Handler{profileUsers: store}
	recorder := httptest.NewRecorder()

	handler.UpdateUserProfile(recorder, updateProfileRequest(`{"phone":"+65 9123-4567"}`))

	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	if store.updateCalls != 0 {
		t.Fatalf("update calls = %d", store.updateCalls)
	}
}

func TestUpdateUserProfileSkipsLookupForUnchangedPhone(t *testing.T) {
	store := &fakeProfileUserStore{
		current: &casdoorsdk.User{Owner: "gfi", Name: "candidate", Phone: "+65 9123-4567"},
	}
	handler := &Handler{profileUsers: store}
	recorder := httptest.NewRecorder()

	handler.UpdateUserProfile(recorder, updateProfileRequest(`{"phone":"+6591234567"}`))

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	if store.phoneLookupCalls != 0 {
		t.Fatalf("phone lookup calls = %d", store.phoneLookupCalls)
	}
	if store.updateCalls != 1 {
		t.Fatalf("update calls = %d", store.updateCalls)
	}
}
