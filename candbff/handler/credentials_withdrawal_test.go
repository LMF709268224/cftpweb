package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"candbff/apierrors"
	pb "github.com/afnandelfin620-star/cftptest/cftp/gcreds"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type withdrawalClient struct {
	pb.CredentialServiceClient
	request  *pb.WithdrawApplicationRequest
	response *pb.ApplicationSummary
	err      error
	upload   *pb.RequestUploadUrlRequest
	submit   *pb.SubmitApplicationRequest
}

func (c *withdrawalClient) WithdrawApplication(_ context.Context, req *pb.WithdrawApplicationRequest, _ ...grpc.CallOption) (*pb.ApplicationSummary, error) {
	c.request = req
	return c.response, c.err
}
func (c *withdrawalClient) RequestUploadUrl(_ context.Context, req *pb.RequestUploadUrlRequest, _ ...grpc.CallOption) (*pb.RequestUploadUrlResponse, error) {
	c.upload = req
	return &pb.RequestUploadUrlResponse{}, nil
}
func (c *withdrawalClient) SubmitApplication(_ context.Context, req *pb.SubmitApplicationRequest, _ ...grpc.CallOption) (*pb.ApplicationSummary, error) {
	c.submit = req
	return &pb.ApplicationSummary{AppUlid: req.AppUlid, CandidateUlid: req.CandidateUlid, Status: "Pending"}, nil
}
func TestWithdrawalUsesAuthenticatedIdentityAndChecksResponse(t *testing.T) {
	const candidate = "01J00000000000000000000000"
	const app = "01J00000000000000000000002"
	for _, tc := range []struct {
		name     string
		response *pb.ApplicationSummary
		err      error
		want     int
	}{
		{"success", &pb.ApplicationSummary{AppUlid: app, CandidateUlid: candidate, Status: "Withdrawn"}, nil, 200},
		{"missing response", nil, nil, 502},
		{"wrong owner", &pb.ApplicationSummary{AppUlid: app, CandidateUlid: "other", Status: "Withdrawn"}, nil, 502},
		{"wrong status", &pb.ApplicationSummary{AppUlid: app, CandidateUlid: candidate, Status: "Approved"}, nil, 502},
		{"approval race", nil, apierrors.Wrap("gcreds", "WithdrawApplication", status.Error(codes.FailedPrecondition, `cannot withdraw application "app" in status "Approved"`)), 409},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := &withdrawalClient{response: tc.response, err: tc.err}
			r := newCandidateHandlerRequest(http.MethodPost, "/api/credentials/applications/"+app+"/withdraw", `{"candidate_ulid":"spoofed","app_ulid":"other"}`, candidate, map[string]string{"appId": app})
			w := httptest.NewRecorder()
			(&Handler{Creds: c}).WithdrawApplication(w, r)
			if w.Code != tc.want {
				t.Fatalf("status %d: %s", w.Code, w.Body.String())
			}
			if c.request.GetCandidateUlid() != candidate || c.request.GetAppUlid() != app {
				t.Fatalf("untrusted identity: %+v", c.request)
			}
			if tc.name == "approval race" {
				var body map[string]any
				_ = json.Unmarshal(w.Body.Bytes(), &body)
				if body["error_code"] != float64(60175) {
					t.Fatalf("error code: %s", w.Body.String())
				}
			}
		})
	}
}
func TestApplicationUploadsAndSubmissionRequireExactApplication(t *testing.T) {
	const candidate = "01J00000000000000000000000"
	for _, endpoint := range []string{"upload", "submit"} {
		for _, app := range []string{"", "01J00000000000000000000002"} {
			t.Run(endpoint+app, func(t *testing.T) {
				c := &withdrawalClient{}
				body, _ := json.Marshal(map[string]any{"app_ulid": app, "candidate_ulid": "spoofed", "cred_def_ulid": "01J00000000000000000000001", "file_hash": "hash", "file_ext": ".pdf", "content_type": "application/pdf", "file_usage": "form", "files": []any{map[string]any{"file_hash": "hash", "file_name": "form.pdf", "file_ext": ".pdf", "file_usage": "form", "file_type": 2}}})
				r := newCandidateHandlerRequest(http.MethodPost, "/", string(body), candidate, nil)
				w := httptest.NewRecorder()
				h := &Handler{Creds: c}
				if endpoint == "upload" {
					h.RequestUploadUrl(w, r)
				} else {
					h.SubmitApplication(w, r)
				}
				if app == "" {
					if w.Code != 400 || c.upload != nil || c.submit != nil {
						t.Fatalf("missing app forwarded: %d", w.Code)
					}
				} else {
					if w.Code != 200 {
						t.Fatalf("status %d: %s", w.Code, w.Body.String())
					}
					if endpoint == "upload" && (c.upload.GetAppUlid() != app || c.upload.GetCandidateUlid() != candidate) {
						t.Fatal("wrong upload binding")
					}
					if endpoint == "submit" && (c.submit.GetAppUlid() != app || c.submit.GetCandidateUlid() != candidate) {
						t.Fatal("wrong submit binding")
					}
				}
			})
		}
	}
}
