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
		if e.ZH == "" || e.EN == "" || strings.ContainsRune(e.ZH, '\uFFFD') || strings.ContainsRune(e.EN, '\uFFFD') {
			t.Errorf("invalid translations: %s", e.Key)
		}
		if strings.Contains(e.ZH, "%s") || strings.Contains(e.EN, "%s") {
			t.Errorf("unexpanded public message: %s", e.Key)
		}
		if e.Template != "" && len(e.Methods) == 0 {
			t.Errorf("unscoped template: %s", e.Key)
		}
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
