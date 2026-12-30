package apierrors

import (
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"strings"
	"testing"
)

func TestWithdrawalAndApplicationBindingErrors(t *testing.T) {
	for _, tc := range []struct {
		service, method, message string
		status                   codes.Code
		code                     int
	}{
		{"gcreds", "WithdrawApplication", `application "old-app" can no longer be withdrawn`, codes.FailedPrecondition, 60174},
		{"gcreds", "WithdrawApplication", `cannot withdraw application "old-app" in status "Approved"`, codes.FailedPrecondition, 60175},
		{"gcreds", "WithdrawApplication", `candidate "other" does not own application "app"`, codes.PermissionDenied, 60169},
		{"gcreds", "WithdrawApplication", `application "app" not found`, codes.NotFound, 60162},
		{"gcreds", "WithdrawApplication", `get withdrawn application: connection lost`, codes.Internal, 60172},
		{"gcreds", "SubmitApplication", `application "app" status is "Withdrawn", expected "PendingUpload"`, codes.FailedPrecondition, 60103},
		{"gcreds", "SubmitApplication", `application "app" does not belong to candidate "user" and definition "def"`, codes.PermissionDenied, 60177},
		{"gcreds", "RequestUploadUrl", `application "app" status is "Withdrawn", expected PendingUpload or Reupload`, codes.FailedPrecondition, 60180},
		{"gcreds", "RequestUploadUrl", `application "app" does not belong to candidate "user" and credential definition "def"`, codes.PermissionDenied, 60179},
		{"gmall", "GetBundlePricingDetail", `your exemption application for course unit "unit" was withdrawn; please waive exemption to purchase at standard price or submit a new application`, codes.FailedPrecondition, 30356},
		{"gmall", "CreateCredentialApplicationOrder", `qualification "qual" is already in an unpaid credential application order "order"; please complete payment or cancel it first`, codes.FailedPrecondition, 30360},
	} {
		entry, ok := Resolve(Wrap(tc.service, tc.method, status.Error(tc.status, tc.message)))
		if !ok || entry.Code != tc.code {
			t.Fatalf("%s/%s mapped to %+v", tc.service, tc.method, entry)
		}
		for _, v := range []struct{ service, method, msg string }{{tc.service, "UnrelatedRPC", tc.message}, {"gexam", tc.method, tc.message}, {tc.service, tc.method, "unexpected prefix " + tc.message}} {
			entry, ok = Resolve(Wrap(v.service, v.method, status.Error(tc.status, v.msg)))
			if !ok || !strings.HasSuffix(entry.Key, "_UNMAPPED") {
				t.Fatalf("unscoped match: %+v", entry)
			}
		}
	}
}
