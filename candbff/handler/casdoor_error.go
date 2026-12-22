package handler

import (
	"candbff/apierrors"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"

	"golang.org/x/oauth2"
)

// WriteCasdoorError is called at a confirmed Casdoor operation boundary. Unknown
// strings remain explicitly unrecognized; they are never guessed from keywords.
func WriteCasdoorError(w http.ResponseWriter, httpStatus int, method string, err error) {
	var protocolError casdoorProtocolError
	var syntaxError *json.SyntaxError
	var typeError *json.UnmarshalTypeError
	if err == nil || errors.As(err, &protocolError) || errors.As(err, &syntaxError) || errors.As(err, &typeError) {
		WriteError(w, httpStatus, "UPSTREAM_RESPONSE_INVALID", "invalid Casdoor response")
		return
	}
	entry, matched := apierrors.Match("casdoor", method, "error", err.Error())
	var oauthError *oauth2.RetrieveError
	if errors.As(err, &oauthError) {
		var body struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(oauthError.Body, &body) == nil {
			entry, matched = apierrors.Match("casdoor", method, "oauth", body.Error)
		}
	}
	if !matched {
		key := "CASDOOR_UNMAPPED"
		var networkError net.Error
		if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &networkError) && networkError.Timeout()) {
			key = "CASDOOR_TIMEOUT"
		} else if networkError != nil {
			key = "CASDOOR_UNAVAILABLE"
		}
		entry, _ = apierrors.Lookup(key)
	}
	if matched && method == "UpdateUser" {
		httpStatus = http.StatusBadRequest
	}
	slog.Error("Casdoor request failed", "method", method, "error_code", entry.Code, "request_id", w.Header().Get("X-Request-ID"), "error", err)
	WriteError(w, httpStatus, ErrorCode(entry.Key), "")
}
