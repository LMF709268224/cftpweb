package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/casdoor/casdoor-go-sdk/casdoorsdk"
)

func TestCandidateSearchUsesEmailAndEveryNameWithoutChoosingDuplicates(t *testing.T) {
	previous := listCandidateProfileUsers
	calls := 0
	listCandidateProfileUsers = func() ([]*casdoorsdk.User, error) {
		calls++
		return []*casdoorsdk.User{
			{Id: "a", Name: "account-not-a-name", Email: "Alex.A@example.test", DisplayName: "Alex Wang", FirstName: "Alex", LastName: "Wang", RealName: "王明"},
			{Id: "b", Email: "alex.b@example.test", DisplayName: "Alex Wang", FirstName: "Alex", LastName: "Wang"},
			{Id: "c", Email: "no-name@example.test"},
		}, nil
	}
	t.Cleanup(func() { listCandidateProfileUsers = previous })
	cache := NewCandidateProfileCache(&adminReadMidClient{})
	if err := cache.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		query string
		count int
	}{
		{" ALEX.A@EXAMPLE.TEST ", 1}, {"alex  wang", 2}, {"Alex", 2}, {"wang", 2}, {"王", 1},
		{"no-name@", 1}, {"account-not-a-name", 0}, {"missing@example.test", 0},
	} {
		t.Run(tc.query, func(t *testing.T) {
			items, more, err := cache.search(tc.query, 20)
			if err != nil || len(items) != tc.count || more {
				t.Fatalf("search = %+v, %v, %v", items, more, err)
			}
		})
	}
	items, more, err := cache.search("alex wang", 1)
	if err != nil || len(items) != 1 || !more {
		t.Fatalf("limited duplicate search = %+v, %v, %v", items, more, err)
	}
	items[0].Email = "mutated"
	again, _, _ := cache.search("alex.a@example.test", 20)
	if again[0].Email != "Alex.A@example.test" {
		t.Fatal("search result mutated cache")
	}
	if calls != 1 {
		t.Fatalf("search reloaded Casdoor %d times", calls)
	}
}

func TestCandidateSearchRefreshReplacesOldKeysAndPreservesSnapshotOnFailure(t *testing.T) {
	previous := listCandidateProfileUsers
	users := []*casdoorsdk.User{{Id: "a", Email: "old@example.test", DisplayName: "Old Name"}, {Id: "deleted", Email: "deleted@example.test"}}
	var loadError error
	listCandidateProfileUsers = func() ([]*casdoorsdk.User, error) { return users, loadError }
	t.Cleanup(func() { listCandidateProfileUsers = previous })
	cache := NewCandidateProfileCache(&adminReadMidClient{})
	if err := cache.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	users = []*casdoorsdk.User{{Id: "a", Email: "new@example.test", DisplayName: "New Name"}}
	if err := cache.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{"old@example.test", "Old Name", "deleted@example.test"} {
		items, _, err := cache.search(query, 20)
		if err != nil || len(items) != 0 {
			t.Fatalf("stale key %q: %+v, %v", query, items, err)
		}
	}
	loadError = errors.New("Casdoor unavailable")
	if err := cache.Refresh(context.Background()); err == nil {
		t.Fatal("expected refresh failure")
	}
	items, _, err := cache.search("new@example.test", 20)
	if err != nil || len(items) != 1 || items[0].CandidateULID != "candidate-a" {
		t.Fatalf("last confirmed snapshot = %+v, %v", items, err)
	}
}

func TestCandidateSearchHandlerDistinguishesEmptyAndUnavailable(t *testing.T) {
	cache := NewCandidateProfileCache(nil)
	cache.ready = true
	cache.users = []*casdoorsdk.User{{Id: "missing-mapping", Email: "unmapped@example.test"}}
	cache.rebuildSearchIndexLocked()
	h := &Handler{CandidateProfiles: cache}
	for _, tc := range []struct {
		query  string
		status int
	}{
		{"", http.StatusBadRequest}, {"unmapped", http.StatusServiceUnavailable}, {"not-found", http.StatusOK},
	} {
		recorder := httptest.NewRecorder()
		h.SearchUsers(recorder, httptest.NewRequest(http.MethodGet, "/api/user/search?q="+tc.query, nil))
		if recorder.Code != tc.status {
			t.Fatalf("query %q: status %d, body %s", tc.query, recorder.Code, recorder.Body.String())
		}
		if tc.status == http.StatusOK {
			var body struct {
				Data struct {
					Candidates []candidateSearchItem `json:"candidates"`
					HasMore    bool                  `json:"has_more"`
				} `json:"data"`
			}
			if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if body.Data.Candidates == nil || len(body.Data.Candidates) != 0 || body.Data.HasMore {
				t.Fatalf("empty search = %s", recorder.Body.String())
			}
		}
	}
	recorder := httptest.NewRecorder()
	(&Handler{}).SearchUsers(recorder, httptest.NewRequest(http.MethodGet, "/api/user/search?q=alex", nil))
	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("missing cache returned %d", recorder.Code)
	}
}

func TestCandidateSearchHandlerLimitsResultsAndDoesNotExposeProfileSecrets(t *testing.T) {
	cache := NewCandidateProfileCache(nil)
	cache.ready = true
	for i := 0; i < 25; i++ {
		id := fmt.Sprintf("user-%02d", i)
		cache.users = append(cache.users, &casdoorsdk.User{Id: id, Email: id + "@example.test", DisplayName: "Same Name", Password: "private"})
		cache.ulidsByUUID[id] = "candidate-" + id
	}
	cache.rebuildSearchIndexLocked()
	recorder := httptest.NewRecorder()
	(&Handler{CandidateProfiles: cache}).SearchUsers(recorder, httptest.NewRequest(http.MethodGet, "/api/user/search?q=Same", nil))
	if recorder.Code != http.StatusOK {
		t.Fatal(recorder.Body.String())
	}
	var body struct {
		Data struct {
			Candidates []map[string]interface{} `json:"candidates"`
			HasMore    bool                     `json:"has_more"`
		} `json:"data"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Data.Candidates) != 20 || !body.Data.HasMore {
		t.Fatal("search did not bound results")
	}
	for _, item := range body.Data.Candidates {
		if len(item) != 6 || item["candidate_ulid"] == "" {
			t.Fatalf("unexpected search fields: %+v", item)
		}
	}
}

func TestCandidateSearchExactEmailDoesNotMatchLongerEmailOrOverwriteDuplicates(t *testing.T) {
	cache := NewCandidateProfileCache(nil)
	cache.ready = true
	cache.users = []*casdoorsdk.User{
		{Id: "a", Email: "a@example.test"},
		{Id: "aa", Email: "aa@example.test"},
		{Id: "duplicate", Email: "A@example.test"},
	}
	for _, user := range cache.users {
		cache.ulidsByUUID[user.Id] = "candidate-" + user.Id
	}
	cache.rebuildSearchIndexLocked()
	items, more, err := cache.search("a@example.test", 20)
	if err != nil || more || len(items) != 2 {
		t.Fatalf("exact email matches = %+v, %v, %v", items, more, err)
	}
	for _, item := range items {
		if item.CandidateULID == "candidate-aa" {
			t.Fatal("exact email matched another address")
		}
	}
}
