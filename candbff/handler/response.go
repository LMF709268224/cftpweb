package handler

import (
	"candbff/apierrors"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const statusClientClosedRequest = 499

type apiResponse struct {
	Code      int         `json:"code"`
	ErrorCode ErrorCode   `json:"error_code,omitempty"` // 业务错误码
	Message   string      `json:"message"`
	Data      interface{} `json:"data,omitempty"`
}

func WriteJSON(w http.ResponseWriter, httpStatus int, data interface{}) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(httpStatus)

	resp := apiResponse{
		Code:      httpStatus,
		ErrorCode: "OK", // 成功时固定返回 OK 或不返回
		Message:   http.StatusText(httpStatus),
		Data:      data,
	}

	if err := json.NewEncoder(w).Encode(resp); err != nil {
		slog.Error("Failed to encode JSON response", "error", err)
	}
}

func WriteError(w http.ResponseWriter, httpStatus int, errorCode ErrorCode, message string) {
	if message != "" {
		slog.Warn("API error", "status", httpStatus, "error_code", errorCode, "request_id", w.Header().Get("X-Request-ID"), "detail", message)
	}

	entry, registered := apierrors.Lookup(string(errorCode))
	if !registered {
		slog.Error("Unregistered API error key", "error_key", errorCode)
		entry, _ = apierrors.Lookup("INTERNAL_ERROR")
		errorCode = ErrInternal
	}
	if specific, ok := apierrors.Match("candbff", string(errorCode), "", message); ok {
		entry = specific
	}
	writeErrorEntry(w, httpStatus, entry)
}

func writeErrorEntry(w http.ResponseWriter, httpStatus int, entry apierrors.Entry) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(httpStatus)
	publicMessage := entry.Message(w.Header().Get("Content-Language"))

	resp := apiResponse{
		Code:      httpStatus,
		ErrorCode: ErrorCode(entry.Key),
		Message:   publicMessage,
	}

	if err := json.NewEncoder(w).Encode(resp); err != nil {
		slog.Error("Failed to encode JSON error response", "error", err)
	}
}

// HandleAppError 统一处理自定义业务错误
func HandleAppError(w http.ResponseWriter, err *AppError) {
	WriteError(w, err.HttpStatus, err.Code, err.Message)
}

// WriteDependencyError keeps an endpoint's existing HTTP semantics while retaining
// the numeric error identity captured at the upstream call boundary.
func WriteDependencyError(w http.ResponseWriter, httpStatus int, err error) {
	if entry, ok := apierrors.Resolve(err); ok {
		slog.Error("Dependency request failed", "error_code", entry.Code, "request_id", w.Header().Get("X-Request-ID"), "error", err)
		writeErrorEntry(w, httpStatus, entry)
		return
	}
	WriteError(w, httpStatus, ErrInternal, "invalid dependency response")
}

func HandleGrpcError(w http.ResponseWriter, err error) {
	handleGrpcError(w, nil, err)
}

func HandleGrpcErrorWithContext(w http.ResponseWriter, ctx context.Context, err error) {
	handleGrpcError(w, ctx, err)
}

func handleGrpcError(w http.ResponseWriter, ctx context.Context, err error) {
	if err == nil {
		return
	}

	st, ok := status.FromError(err)
	if !ok {
		slog.Error("Non-gRPC handler error", "error", err)
		WriteError(w, http.StatusInternalServerError, ErrInternal, "internal server error")
		return
	}
	if st.Code() == codes.Canceled && ctx != nil && ctx.Err() == context.Canceled {
		slog.Debug("Downstream gRPC request canceled by client", "grpc_code", st.Code())
		w.WriteHeader(statusClientClosedRequest)
		return
	}

	var httpStatus int
	var errorCode ErrorCode

	switch st.Code() {
	case codes.NotFound:
		httpStatus = http.StatusNotFound
		errorCode = ErrNotFound
	case codes.InvalidArgument:
		httpStatus = http.StatusBadRequest
		errorCode = ErrInvalidRequest
	case codes.AlreadyExists:
		httpStatus = http.StatusConflict
		errorCode = ErrInvalidRequest // 或者定义具体的 ALREADY_EXISTS
	case codes.Aborted, codes.FailedPrecondition:
		httpStatus = http.StatusConflict
		errorCode = ErrPrecondition
	case codes.PermissionDenied:
		httpStatus = http.StatusForbidden
		errorCode = ErrForbidden
	case codes.Unauthenticated:
		httpStatus = http.StatusUnauthorized
		errorCode = ErrUnauthorized
	case codes.ResourceExhausted:
		httpStatus = http.StatusTooManyRequests
		errorCode = ErrInternal // 或定义具体的 RESOURCE_EXHAUSTED
	case codes.Unavailable:
		httpStatus = http.StatusServiceUnavailable
		errorCode = ErrServiceUnavailable
	case codes.DeadlineExceeded:
		httpStatus = http.StatusGatewayTimeout
		errorCode = ErrServiceUnavailable
	default:
		httpStatus = http.StatusInternalServerError
		errorCode = ErrInternal
	}

	if entry, known := apierrors.Resolve(err); known {
		errorCode = ErrorCode(entry.Key)
	}
	var upstream *apierrors.UpstreamError
	if errors.As(err, &upstream) {
		slog.Error("Downstream request failed", "service", upstream.Source, "method", upstream.Method,
			"grpc_code", st.Code(), "error_code", errorCode, "request_id", w.Header().Get("X-Request-ID"), "error", err)
	} else {
		slog.Error("Downstream error has no registered source", "grpc_code", st.Code(), "error", err)
	}
	if entry, known := apierrors.Resolve(err); known {
		writeErrorEntry(w, httpStatus, entry)
	} else {
		WriteError(w, httpStatus, errorCode, st.Message())
	}
}

// nopResponseWriter is a dummy ResponseWriter used solely to satisfy http.MaxBytesReader
// without actually writing anything to a real connection.
type nopResponseWriter struct{}

func (nopResponseWriter) Header() http.Header         { return http.Header{} }
func (nopResponseWriter) Write(b []byte) (int, error) { return len(b), nil }
func (nopResponseWriter) WriteHeader(int)             {}

func ReadJSON(r *http.Request, dest interface{}) error {
	r.Body = http.MaxBytesReader(nopResponseWriter{}, r.Body, 1<<20)
	return json.NewDecoder(r.Body).Decode(dest)
}
