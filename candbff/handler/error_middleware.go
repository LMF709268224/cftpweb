package handler

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5/middleware"
	"golang.org/x/text/language"
)

// ErrorContext sets a response language and request ID shared by all writer wrappers.
// It never replaces an already-started stream with a JSON response.
func ErrorContext(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		matcher := language.NewMatcher([]language.Tag{language.English, language.Chinese})
		tag, _, _ := matcher.Match(language.Make("en"))
		if tags, _, err := language.ParseAcceptLanguage(r.Header.Get("Accept-Language")); err == nil {
			tag, _, _ = matcher.Match(tags...)
		}
		lang := "en"
		if strings.HasPrefix(tag.String(), "zh") {
			lang = "zh"
		}
		w.Header().Set("Content-Language", lang)
		w.Header().Add("Vary", "Accept-Language")
		w.Header().Set("X-Request-ID", middleware.GetReqID(r.Context()))
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		defer func() {
			if err := recover(); err != nil {
				if err == http.ErrAbortHandler {
					panic(err)
				}
				slog.Error("Candidate request panicked", "request_id", middleware.GetReqID(r.Context()), "error", err)
				if ww.Status() == 0 {
					WriteError(ww, http.StatusInternalServerError, ErrInternal, "request panic")
				}
			}
		}()
		next.ServeHTTP(ww, r)
	})
}

// ErrorTimeout retains chi's cooperative timeout semantics and uses the API envelope.
func ErrorTimeout(timeout time.Duration) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ctx, cancel := context.WithTimeout(r.Context(), timeout)
			defer cancel()
			ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			next.ServeHTTP(ww, r.WithContext(ctx))
			if ww.Status() == 0 && ctx.Err() == context.DeadlineExceeded {
				WriteError(ww, http.StatusGatewayTimeout, "REQUEST_TIMEOUT", "request timeout")
			}
		})
	}
}
