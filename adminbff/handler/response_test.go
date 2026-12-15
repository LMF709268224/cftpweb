package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestReadJSONRejectsOversizedBody(t *testing.T) {
	body := `{"value":"` + strings.Repeat("x", 1<<20) + `"}`
	req := httptest.NewRequest("POST", "/", strings.NewReader(body))

	var input struct {
		Value string `json:"value"`
	}
	if err := ReadJSON(req, &input); err == nil {
		t.Fatal("ReadJSON() error = nil, want request size error")
	}
}

func TestGrpcErrorPreservesValidationAndConflictReasons(t *testing.T) {
	tests := []struct {
		name       string
		grpcCode   codes.Code
		message    string
		wantStatus int
		wantCode   ErrorCode
	}{
		{"validation", codes.InvalidArgument, "thumbnail_object_key is invalid: file hash must be exactly 64 hex characters", http.StatusBadRequest, ErrInvalidRequest},
		{"precondition", codes.FailedPrecondition, "thumbnail is required to publish active resource pack", http.StatusConflict, ErrPrecondition},
		{"duplicate", codes.AlreadyExists, "resource pack respath already exists", http.StatusConflict, ErrInvalidRequest},
		{"version conflict", codes.Aborted, "resource pack version conflict", http.StatusConflict, ErrPrecondition},
		{"concurrent operation", codes.Aborted, "resource pack series is locked by another request", http.StatusConflict, ErrPrecondition},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			HandleGrpcError(recorder, status.Error(tt.grpcCode, tt.message))
			var response apiResponse
			if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			if recorder.Code != tt.wantStatus || response.Code != tt.wantStatus || response.ErrorCode != tt.wantCode || response.Message != tt.message {
				t.Fatalf("HTTP %d, response %#v; want HTTP %d, code %s, reason %q", recorder.Code, response, tt.wantStatus, tt.wantCode, tt.message)
			}
		})
	}
}

func TestGrpcInternalErrorKeepsDiagnosticDetailsInLogs(t *testing.T) {
	recorder := httptest.NewRecorder()
	HandleGrpcError(recorder, status.Error(codes.Internal, "database diagnostic details"))
	var response apiResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if recorder.Code != http.StatusInternalServerError || response.ErrorCode != ErrInternal || response.Message != http.StatusText(http.StatusInternalServerError) {
		t.Fatalf("unexpected internal error response: %#v", response)
	}
}
