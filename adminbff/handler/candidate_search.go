package handler

import (
	"errors"
	"net/http"
	"sort"
	"strings"
)

// Search uses the same Casdoor user snapshot and GMID mappings as ListUsers.
// Keep the actual name fields separate; an account name is not a person's name.
type candidateSearchItem struct {
	CandidateULID string `json:"candidate_ulid"`
	Email         string `json:"email"`
	DisplayName   string `json:"display_name"`
	RealName      string `json:"real_name"`
	FirstName     string `json:"first_name"`
	LastName      string `json:"last_name"`
}

type candidateSearchIndex struct {
	profiles map[string]candidateSearchItem
	emails   map[string][]string
	names    map[string][]string
}

func normalizeCandidateSearch(value string) string {
	return strings.ToLower(strings.Join(strings.Fields(value), " "))
}

// Caller holds c.mu. Replacing all three maps together also removes old email/name keys.
func (c *CandidateProfileCache) rebuildSearchIndexLocked() {
	index := candidateSearchIndex{
		profiles: make(map[string]candidateSearchItem),
		emails:   make(map[string][]string),
		names:    make(map[string][]string),
	}
	for _, user := range c.users {
		if user == nil || strings.TrimSpace(user.Id) == "" {
			continue
		}
		uuid := strings.TrimSpace(user.Id)
		if _, exists := index.profiles[uuid]; exists {
			continue
		}
		item := candidateSearchItem{
			CandidateULID: c.ulidsByUUID[uuid], Email: user.Email,
			DisplayName: user.DisplayName, RealName: user.RealName,
			FirstName: user.FirstName, LastName: user.LastName,
		}
		index.profiles[uuid] = item
		if email := normalizeCandidateSearch(user.Email); email != "" {
			index.emails[email] = append(index.emails[email], uuid)
		}
		seenNames := make(map[string]bool)
		for _, name := range []string{user.DisplayName, user.RealName, user.FirstName, user.LastName, user.FirstName + " " + user.LastName} {
			key := normalizeCandidateSearch(name)
			if key != "" && !seenNames[key] {
				index.names[key] = append(index.names[key], uuid)
				seenNames[key] = true
			}
		}
	}
	c.searchIndex = index
}

func (c *CandidateProfileCache) search(query string, limit int) ([]candidateSearchItem, bool, error) {
	if c == nil {
		return nil, false, errors.New("user identity cache is not configured")
	}
	c.mu.RLock()
	defer c.mu.RUnlock()
	if !c.ready || c.searchIndex.profiles == nil {
		return nil, false, errors.New("user identity cache is not ready")
	}
	query = normalizeCandidateSearch(query)
	if query == "" || limit < 1 {
		return nil, false, errors.New("a search term and positive limit are required")
	}
	// A name or email can belong to multiple accounts. Never overwrite or pick one.
	matches := make(map[string]bool)
	for _, uuid := range c.searchIndex.emails[query] {
		matches[uuid] = true
	}
	// A complete email is an exact lookup, so e.g. a@example.test does not
	// accidentally also select aa@example.test. Duplicate emails remain visible.
	if len(matches) == 0 {
		for _, uuid := range c.searchIndex.names[query] {
			matches[uuid] = true
		}
		for _, index := range []map[string][]string{c.searchIndex.emails, c.searchIndex.names} {
			for key, uuids := range index {
				if strings.Contains(key, query) {
					for _, uuid := range uuids {
						if _, exists := matches[uuid]; !exists {
							matches[uuid] = false
						}
					}
				}
			}
		}
	}
	type match struct {
		item  candidateSearchItem
		exact bool
	}
	items := make([]match, 0, len(matches))
	seen := make(map[string]bool)
	for uuid, exact := range matches {
		item := c.searchIndex.profiles[uuid]
		if item.CandidateULID == "" {
			return nil, false, errors.New("matching user has no confirmed candidate identity mapping")
		}
		if seen[item.CandidateULID] {
			return nil, false, errors.New("multiple matching accounts share a candidate identity mapping")
		}
		items = append(items, match{item, exact})
		seen[item.CandidateULID] = true
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].exact != items[j].exact {
			return items[i].exact
		}
		left, right := items[i].item, items[j].item
		if left.Email != right.Email {
			return left.Email < right.Email
		}
		return left.CandidateULID < right.CandidateULID
	})
	hasMore := len(items) > limit
	if hasMore {
		items = items[:limit]
	}
	result := make([]candidateSearchItem, 0, len(items))
	for _, item := range items {
		result = append(result, item.item)
	}
	return result, hasMore, nil
}

// SearchUsers GET /api/user/search?q=... . Business lists still receive candidate_ulid.
func (h *Handler) SearchUsers(w http.ResponseWriter, r *http.Request) {
	query := normalizeCandidateSearch(r.URL.Query().Get("q"))
	if query == "" || len([]rune(query)) > 200 {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "search term must contain 1 to 200 characters")
		return
	}
	if _, err := h.CandidateProfiles.UsersOrRefresh(r.Context()); err != nil {
		WriteError(w, http.StatusServiceUnavailable, ErrServiceUnavailable, "user identity search is unavailable")
		return
	}
	items, hasMore, err := h.CandidateProfiles.search(query, 20)
	if err != nil {
		WriteError(w, http.StatusServiceUnavailable, ErrServiceUnavailable, "user identity search is unavailable or incomplete")
		return
	}
	WriteJSON(w, http.StatusOK, struct {
		Candidates []candidateSearchItem `json:"candidates"`
		HasMore    bool                  `json:"has_more"`
	}{items, hasMore})
}
