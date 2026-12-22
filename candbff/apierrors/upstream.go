package apierrors

import (
	"context"
	"errors"
	"strings"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type UpstreamError struct {
	Source, Method string
	Cause          error
}

func (e *UpstreamError) Error() string              { return e.Cause.Error() }
func (e *UpstreamError) Unwrap() error              { return e.Cause }
func (e *UpstreamError) GRPCStatus() *status.Status { return status.Convert(e.Cause) }
func Wrap(source, method string, err error) error {
	if err == nil {
		return nil
	}
	return &UpstreamError{source, method, err}
}

func UnaryInterceptor(source string) grpc.UnaryClientInterceptor {
	return func(ctx context.Context, method string, req, reply any, cc *grpc.ClientConn, invoke grpc.UnaryInvoker, opts ...grpc.CallOption) error {
		return Wrap(source, method[strings.LastIndex(method, "/")+1:], invoke(ctx, method, req, reply, cc, opts...))
	}
}

func Resolve(err error) (Entry, bool) {
	var upstream *UpstreamError
	if !errors.As(err, &upstream) {
		return Entry{}, false
	}
	st := status.Convert(upstream.Cause)
	if e, ok := Match(upstream.Source, upstream.Method, st.Code().String(), st.Message()); ok {
		return e, true
	}
	kind := "UNMAPPED"
	switch {
	case errors.Is(err, context.DeadlineExceeded), st.Code() == codes.DeadlineExceeded:
		kind = "TIMEOUT"
	case st.Code() == codes.Unavailable:
		kind = "UNAVAILABLE"
	}
	return Lookup(strings.ToUpper(upstream.Source) + "_" + kind)
}
