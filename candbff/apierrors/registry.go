// Package apierrors owns CandBFF's public error contract. Upstream text is only
// matched against reviewed, source- and operation-scoped templates.
package apierrors

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

//go:embed registry.json
var registryJSON []byte

//go:embed messages/zh.json
var chineseJSON []byte

//go:embed messages/en.json
var englishJSON []byte

var chineseMessages map[int]string
var englishMessages map[int]string
var chineseDetails detailCatalog
var englishDetails detailCatalog

type Entry struct {
	Code        int      `json:"code"`
	Key         string   `json:"key"`
	Source      string   `json:"source"`
	Methods     []string `json:"methods,omitempty"`
	Status      string   `json:"status,omitempty"`
	Template    string   `json:"template,omitempty"`
	Aliases     []string `json:"aliases,omitempty"`
	Evidence    []string `json:"evidence"`
	matchedText string
}

var Entries []Entry
var byKey map[string]Entry
var byCode map[int]Entry
var patterns map[int][]*regexp.Regexp

func init() {
	if err := json.Unmarshal(registryJSON, &Entries); err != nil {
		panic(err)
	}
	var err error
	if chineseMessages, err = loadMessages(chineseJSON, Entries); err != nil {
		panic(fmt.Errorf("invalid Chinese error messages: %w", err))
	}
	if englishMessages, err = loadMessages(englishJSON, Entries); err != nil {
		panic(fmt.Errorf("invalid English error messages: %w", err))
	}
	chineseDetails = loadDetails(chineseJSON)
	englishDetails = loadDetails(englishJSON)
	validateDetailLanguages()
	byKey = map[string]Entry{}
	byCode = map[int]Entry{}
	patterns = map[int][]*regexp.Regexp{}
	for _, e := range Entries {
		if e.Code < 1000 || e.Key == "" || len(e.Evidence) == 0 {
			panic(fmt.Sprintf("incomplete API error registration: %d", e.Code))
		}
		if _, ok := byKey[e.Key]; ok {
			panic("duplicate API error key: " + e.Key)
		}
		if _, ok := byCode[e.Code]; ok {
			panic(fmt.Sprintf("duplicate API error code: %d", e.Code))
		}
		byKey[e.Key] = e
		byCode[e.Code] = e
		if e.Template != "" {
			patterns[e.Code] = append(patterns[e.Code], CompileTemplate(e.Template))
		}
		for _, alias := range e.Aliases {
			patterns[e.Code] = append(patterns[e.Code], CompileTemplate(alias))
		}
	}
}

// Both catalogs must contain exactly the registered codes; missing translations
// are configuration errors, never replaced with text from another language.
func loadMessages(data []byte, entries []Entry) (map[int]string, error) {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return nil, err
	}
	delete(raw, "_details")
	data, _ = json.Marshal(raw)
	var messages map[int]string
	if err := json.Unmarshal(data, &messages); err != nil {
		return nil, err
	}
	if len(messages) != len(entries) {
		return nil, fmt.Errorf("expected %d messages, got %d", len(entries), len(messages))
	}
	for _, e := range entries {
		message, exists := messages[e.Code]
		if !exists || strings.TrimSpace(message) == "" || strings.ContainsRune(message, '\uFFFD') {
			return nil, fmt.Errorf("missing or invalid message for code %d", e.Code)
		}
	}
	return messages, nil
}

// CompileTemplate recognizes only Go format verbs present in reviewed templates.
// Matching is anchored; wildcards never determine the service or business cause.
func CompileTemplate(template string) *regexp.Regexp {
	var b strings.Builder
	b.WriteString("\\A")
	for i := 0; i < len(template); {
		if template[i] == '%' && i+1 < len(template) {
			switch template[i+1] {
			case '%':
				b.WriteString("%")
				i += 2
				continue
			case 'q':
				b.WriteString(`(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')`)
				i += 2
				continue
			case 'd':
				b.WriteString(`-?\d+`)
				i += 2
				continue
			case 's', 'v', 'w':
				b.WriteString(`(?s:.*?)`)
				i += 2
				continue
			}
		}
		b.WriteString(regexp.QuoteMeta(template[i : i+1]))
		i++
	}
	b.WriteString("\\z")
	return regexp.MustCompile(b.String())
}

func Lookup(key string) (Entry, bool)   { e, ok := byKey[key]; return e, ok }
func LookupCode(code int) (Entry, bool) { e, ok := byCode[code]; return e, ok }
func (e Entry) Message(language string) string {
	if strings.HasPrefix(strings.ToLower(language), "zh") {
		return e.withDetails(chineseMessages[e.Code], chineseDetails)
	}
	return e.withDetails(englishMessages[e.Code], englishDetails)
}

func Match(source, method, status, text string) (Entry, bool) {
	// Exact templates take precedence over parameterized templates.
	for _, exact := range []bool{true, false} {
		for _, e := range Entries {
			if e.Source != source || e.Status != status || e.Template == "" || (e.Template == text) != exact {
				continue
			}
			allowed := false
			for _, m := range e.Methods {
				if m == method {
					allowed = true
					break
				}
			}
			if !allowed {
				continue
			}
			for _, pattern := range patterns[e.Code] {
				if pattern.MatchString(text) {
					e.matchedText = text
					return e, true
				}
			}
		}
	}
	return Entry{}, false
}
