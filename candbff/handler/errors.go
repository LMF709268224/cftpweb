package handler

import (
	"candbff/apierrors"
	"encoding/json"
	"fmt"
)

// ErrorCode keeps readable internal keys; the HTTP wire contract uses registry numbers.
type ErrorCode string

func (c ErrorCode) MarshalJSON() ([]byte, error) {
	if c == "OK" {
		return json.Marshal("OK")
	}
	e, ok := apierrors.Lookup(string(c))
	if !ok {
		return nil, fmt.Errorf("unregistered error key: %s", c)
	}
	return json.Marshal(e.Code)
}

func (c *ErrorCode) UnmarshalJSON(data []byte) error {
	if string(data) == `"OK"` {
		*c = "OK"
		return nil
	}
	var number int
	if err := json.Unmarshal(data, &number); err != nil {
		return err
	}
	e, ok := apierrors.LookupCode(number)
	if !ok {
		return fmt.Errorf("unregistered error number: %d", number)
	}
	*c = ErrorCode(e.Key)
	return nil
}

const (
	// 通用错误
	ErrInternal           ErrorCode = "INTERNAL_ERROR"
	ErrInvalidRequest     ErrorCode = "INVALID_REQUEST"
	ErrUnauthorized       ErrorCode = "UNAUTHORIZED"
	ErrForbidden          ErrorCode = "FORBIDDEN"
	ErrNotFound           ErrorCode = "NOT_FOUND"
	ErrNotImplemented     ErrorCode = "NOT_IMPLEMENTED"
	ErrPrecondition       ErrorCode = "PRECONDITION_FAILED"
	ErrServiceUnavailable ErrorCode = "SERVICE_UNAVAILABLE"
	ErrRateLimited        ErrorCode = "RATE_LIMITED"

	// 认证模块
	ErrAuthFailed           ErrorCode = "AUTH_FAILED"
	ErrLoginStateInvalid    ErrorCode = "LOGIN_STATE_INVALID"
	ErrNotStudent           ErrorCode = "NON_STUDENT_LOGIN_DENIED"
	ErrTokenExpired         ErrorCode = "TOKEN_EXPIRED"
	ErrInvalidToken         ErrorCode = "INVALID_TOKEN"
	ErrPasswordIncorrect    ErrorCode = "PASSWORD_INCORRECT"
	ErrProfileUpdateFailed  ErrorCode = "PROFILE_UPDATE_FAILED"
	ErrPhoneAlreadyInUse    ErrorCode = "PHONE_ALREADY_IN_USE"
	ErrIdentityTypeInvalid  ErrorCode = "IDENTITY_TYPE_INVALID"
	ErrIdentityTypeRequired ErrorCode = "IDENTITY_TYPE_REQUIRED"
	ErrIDCardLast4Invalid   ErrorCode = "ID_CARD_LAST4_INVALID"
	ErrIDCardLast4Required  ErrorCode = "ID_CARD_LAST4_REQUIRED"

	// 课程/管线模块
	ErrPipelineNotFound ErrorCode = "PIPELINE_NOT_FOUND"
	ErrAlreadyPurchased ErrorCode = "ALREADY_PURCHASED"
	ErrInvalidPipeline  ErrorCode = "INVALID_PIPELINE"

	// 考试模块
	ErrExamNotFound ErrorCode = "EXAM_NOT_FOUND"
	ErrNotEligible  ErrorCode = "NOT_ELIGIBLE"
	ErrSignupFailed ErrorCode = "SIGNUP_FAILED"
	ErrRetakeDenied ErrorCode = "RETAKE_DENIED"

	// 支付/订单模块
	ErrPaymentFailed ErrorCode = "PAYMENT_FAILED"
	ErrOrderNotFound ErrorCode = "ORDER_NOT_FOUND"
	ErrInvalidAmount ErrorCode = "INVALID_AMOUNT"

	// 档案/会员模块
	ErrMembershipExpired ErrorCode = "MEMBERSHIP_EXPIRED"
	ErrRecordRejected    ErrorCode = "RECORD_REJECTED"
)

// AppError 自定义业务错误
type AppError struct {
	HttpStatus int
	Code       ErrorCode
	Message    string
}

func (e *AppError) Error() string {
	return fmt.Sprintf("[%s] %s", e.Code, e.Message)
}

func NewError(httpStatus int, code ErrorCode, message string) *AppError {
	return &AppError{
		HttpStatus: httpStatus,
		Code:       code,
		Message:    message,
	}
}
