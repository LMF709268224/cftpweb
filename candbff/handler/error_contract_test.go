package handler

import (
	"candbff/apierrors"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5/middleware"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestErrorContractLanguagesAndNumericCode(t *testing.T) {
	for _, language := range []string{"zh-CN", "en-US", "fr-FR,zh-CN;q=0.9"} {
		r := httptest.NewRequest("POST", "/api/test", nil)
		r.Header.Set("Accept-Language", language)
		w := httptest.NewRecorder()
		middleware.RequestID(ErrorContext(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			HandleGrpcError(w, apierrors.Wrap("gmall", "CreateStageOrder", status.Error(codes.FailedPrecondition, `candidate has an in-progress stage purchase; please complete or cancel order "123" first`)))
		}))).ServeHTTP(w, r)
		var body struct {
			Code      int    `json:"code"`
			ErrorCode int    `json:"error_code"`
			Message   string `json:"message"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if body.Code != 409 || body.ErrorCode != 30125 {
			t.Fatalf("wrong contract: %s", w.Body.String())
		}
		if w.Header().Get("X-Request-ID") == "" {
			t.Fatal("missing request ID")
		}
		if strings.Contains(language, "zh") && !strings.Contains(body.Message, "阶段订单") {
			t.Fatalf("wrong language: %s", body.Message)
		}
		if language == "en-US" && !strings.Contains(body.Message, "stage order") {
			t.Fatalf("wrong language: %s", body.Message)
		}
	}
}

func TestRecoveryDoesNotCorruptStartedResponse(t *testing.T) {
	for _, started := range []bool{false, true} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/api/test", nil)
		ErrorContext(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if started {
				w.WriteHeader(200)
				_, _ = w.Write([]byte("stream"))
			}
			panic("private detail")
		})).ServeHTTP(w, r)
		if strings.Contains(w.Body.String(), "private detail") {
			t.Fatal("panic detail exposed")
		}
		if started && w.Body.String() != "stream" {
			t.Fatal("stream corrupted", w.Body.String())
		}
		if !started && w.Code != 500 {
			t.Fatal("missing JSON panic response")
		}
	}
}
