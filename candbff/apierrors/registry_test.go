package apierrors

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestRegistryRangesAndTranslations(t *testing.T) {
	bases := map[string]int{"candbff": 0, "gmail": 10000, "gexam": 20000, "gmall": 30000, "gcc": 40000, "glms": 50000, "gcreds": 60000, "gprog": 70000, "gpay": 80000, "gmbr": 90000, "gmsg": 100000, "gmid": 110000, "casdoor": 120000}
	for _, e := range Entries {
		base, ok := bases[e.Source]
		if !ok || e.Code < base || e.Code >= base+10000 {
			t.Errorf("out-of-range error: %+v", e)
		}
		if e.Message("zh") == "" || e.Message("en") == "" || strings.ContainsRune(e.Message("zh"), '\uFFFD') || strings.ContainsRune(e.Message("en"), '\uFFFD') {
			t.Errorf("invalid translations: %s", e.Key)
		}
		if strings.Contains(e.Message("zh"), "%s") || strings.Contains(e.Message("en"), "%s") {
			t.Errorf("unexpanded public message: %s", e.Key)
		}
		if e.Template != "" && len(e.Methods) == 0 {
			t.Errorf("unscoped template: %s", e.Key)
		}
	}
}

func TestExamDeliveryErrorMappings(t *testing.T) {
	for _, tc := range []struct {
		source, method string
		status         codes.Code
		message        string
		code           int
	}{
		{"gcc", "GetUnitDetail", codes.InvalidArgument, `field "unit_ulid" is required but was empty`, 40122},
		{"gcc", "GetUnitDetail", codes.InvalidArgument, `unit_ulid must be a valid ULID, got: "bad"`, 40132},
		{"gcc", "GetUnitDetail", codes.Internal, "get unit: database unavailable", 40133},
		{"gcc", "GetUnitDetail", codes.NotFound, `unit "example" not found`, 40134},
		{"gcc", "GetUnitDetail", codes.Internal, "unmarshal exemption_quals: invalid JSON", 40135},
		{"gprog", "GetExamURL", codes.FailedPrecondition, `course unit "example" does not have an exam configuration`, 70103},
		{"gprog", "GetExamURL", codes.FailedPrecondition, `offline exam scheduling is not supported for course unit "example"`, 70157},
		{"gprog", "GetExamURL", codes.FailedPrecondition, `online exam scheduling is not supported for course unit "example"`, 70158},
		{"gprog", "GetExamURL", codes.InvalidArgument, `gcc: field "unit_ulid" is required but was empty`, 70159},
		{"gprog", "GetExamURL", codes.InvalidArgument, `gcc: unit_ulid must be a valid ULID, got: "bad"`, 70160},
		{"gprog", "GetExamURL", codes.Internal, "gcc: get unit: database unavailable", 70161},
		{"gprog", "GetExamURL", codes.NotFound, `gcc: unit "example" not found`, 70162},
		{"gprog", "GetExamURL", codes.Internal, "gcc: unmarshal exemption_quals: invalid JSON", 70163},
	} {
		entry, ok := Resolve(Wrap(tc.source, tc.method, status.Error(tc.status, tc.message)))
		if !ok || entry.Code != tc.code {
			t.Fatalf("incorrect mapping: %+v", entry)
		}
		for _, variant := range []struct{ source, method, message string }{
			{tc.source, "UnrelatedRPC", tc.message},
			{"gmall", tc.method, tc.message},
			{tc.source, tc.method, "unrecognized prefix " + tc.message},
		} {
			entry, ok = Resolve(Wrap(variant.source, variant.method, status.Error(tc.status, variant.message)))
			if !ok || !strings.HasSuffix(entry.Key, "_UNMAPPED") {
				t.Fatalf("guessed mapping: %+v", entry)
			}
		}
	}
}

func TestBillingErrorMappingsStayScoped(t *testing.T) {
	for _, tc := range []struct {
		code    int
		status  codes.Code
		message string
	}{
		{30353, codes.Internal, "gpay returned no final bill"},
		{30354, codes.Internal, `failed to persist invoice reference for order "order-123": database unavailable`},
		{30355, codes.InvalidArgument, "stripe_invoice_id must be a Stripe invoice ID of at most 255 characters"},
	} {
		entry, ok := Resolve(Wrap("gmall", "InitiatePayment", status.Error(tc.status, tc.message)))
		if !ok || entry.Code != tc.code {
			t.Fatalf("wrong billing mapping: %+v", entry)
		}
		entry, ok = Resolve(Wrap("gmall", "PreviewPayment", status.Error(tc.status, tc.message)))
		if !ok || entry.Key != "GMALL_UNMAPPED" {
			t.Fatalf("guessed wrong operation: %+v", entry)
		}
	}
}

func TestMessageCatalogRejectsMissingExtraOrInvalidTranslations(t *testing.T) {
	entries := []Entry{{Code: 1000}, {Code: 1001}}
	for _, data := range []string{
		`{"1000":"first"}`,
		`{"1000":"first","1002":"wrong code"}`,
		`{"1000":"first","1001":"second","1002":"extra"}`,
		`{"1000":"first","1001":" "}`,
		`{"1000":"first","1001":"\uFFFD"}`,
	} {
		if _, err := loadMessages([]byte(data), entries); err == nil {
			t.Errorf("accepted invalid catalog: %s", data)
		}
	}
	messages, err := loadMessages([]byte(`{"1000":"第一条","1001":"第二条"}`), entries)
	if err != nil || messages[1001] != "第二条" {
		t.Fatalf("valid catalog rejected: %v", err)
	}
}

func TestMappingRequiresSourceMethodAndWholeTemplate(t *testing.T) {
	message := `candidate has an in-progress stage purchase; please complete or cancel order "order-1" first`
	entry, ok := Resolve(Wrap("gmall", "CreateStageOrder", status.Error(codes.FailedPrecondition, message)))
	if !ok || entry.Code != 30125 {
		t.Fatalf("mapped=%+v, ok=%v", entry, ok)
	}
	for _, tc := range []struct{ source, method, message string }{{"glms", "CreateStageOrder", message}, {"gmall", "GetBundle", message}, {"gmall", "CreateStageOrder", "unrelated prefix " + message}} {
		entry, ok = Resolve(Wrap(tc.source, tc.method, status.Error(codes.FailedPrecondition, tc.message)))
		if !ok || !strings.HasSuffix(entry.Key, "_UNMAPPED") {
			t.Fatalf("guessed source/cause: %+v", entry)
		}
	}
	entry, ok = Match("casdoor", "UpdateUser", "error", `Field 'name' contains forbidden characters: "/?:#&%=+;"`)
	if !ok || entry.Code != 120800 || !strings.Contains(entry.Message("zh"), "账号名称") {
		t.Fatalf("profile rejection not mapped: %+v", entry)
	}
}

func TestExactQuizStatusDoesNotConfuseExpiredWithCompleted(t *testing.T) {
	for _, tc := range []struct {
		state string
		code  int
	}{{"completed", 50990}, {"expired", 0}, {"abandoned", 0}} {
		e, ok := Match("glms", "SaveQuizDraft", "FailedPrecondition", fmt.Sprintf("quiz attempt is not_in_progress (status: %q)", tc.state))
		if ok {
			t.Fatal("matched a changed upstream template", e)
		}
		e, ok = Match("glms", "SaveQuizDraft", "FailedPrecondition", fmt.Sprintf("quiz attempt is not in_progress (status: %q)", tc.state))
		if !ok || (tc.code != 0 && e.Code != tc.code) || (tc.code == 0 && e.Code == 50990) {
			t.Fatalf("state %s mapped incorrectly: %+v", tc.state, e)
		}
	}
}

func TestInterceptorPreservesStatusAndCause(t *testing.T) {
	cause := status.Error(codes.Unavailable, "backend unavailable")
	err := UnaryInterceptor("gexam")(context.Background(), "/gexam.GExamService/GetExamDetail", nil, nil, nil, func(context.Context, string, any, any, *grpc.ClientConn, ...grpc.CallOption) error { return cause })
	if status.Code(err) != codes.Unavailable || !errors.Is(err, cause) {
		t.Fatal("RPC status/cause lost", err)
	}
	e, ok := Resolve(err)
	if !ok || e.Code != 20002 {
		t.Fatalf("service unavailable not scoped: %+v", e)
	}
}
