package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/casdoor/casdoor-go-sdk/casdoorsdk"
)

// Only a Casdoor business response is suitable for displaying as a rejection reason.
// Transport errors and malformed responses may contain internal request details.
type casdoorProfileRejection struct{ message string }

type casdoorProtocolError struct{ cause error }

func (e casdoorProtocolError) Error() string { return e.cause.Error() }
func (e casdoorProtocolError) Unwrap() error { return e.cause }

func (e casdoorProfileRejection) Error() string { return e.message }

func updateCasdoorProfileUser(user *casdoorsdk.User) (bool, error) {
	if user == nil || user.Owner == "" || user.Name == "" {
		return false, errors.New("Casdoor user identity is missing")
	}
	body, err := json.Marshal(user)
	if err != nil {
		return false, err
	}
	endpoint := casdoorsdk.GetUrl("update-user", map[string]string{"id": user.Owner + "/" + user.Name})
	// The SDK's UpdateUser uses fmt.Errorf(msg), which corrupts literal percent signs.
	// Keep SDK authentication/transport, but decode the business response ourselves.
	raw, err := casdoorsdk.DoPostBytesRaw(endpoint, "text/plain;charset=UTF-8", bytes.NewReader(body))
	if err != nil {
		return false, err
	}
	var response casdoorsdk.Response
	if err := json.Unmarshal(raw, &response); err != nil {
		return false, casdoorProtocolError{cause: err}
	}
	switch response.Status {
	case "error":
		return false, casdoorProfileRejection{message: response.Msg}
	case "ok":
		return response.Data == "Affected", nil
	default:
		return false, casdoorProtocolError{cause: fmt.Errorf("unexpected Casdoor response status: %q", response.Status)}
	}
}
