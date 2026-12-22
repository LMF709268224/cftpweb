package apierrors

import (
	_ "embed"
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

//go:embed calls.json
var callsJSON []byte

//go:embed casdoor_calls.json
var casdoorCallsJSON []byte

func TestDownstreamCallsMustBeRegistered(t *testing.T) {
	var calls map[string][]string
	if err := json.Unmarshal(callsJSON, &calls); err != nil {
		t.Fatal(err)
	}
	fields := map[string]string{"Gcc": "gcc", "Creds": "gcreds", "Gexam": "gexam", "Lms": "glms", "Mall": "gmall", "Gmbr": "gmbr", "Gmid": "gmid", "Gmsg": "gmsg", "Gpay": "gpay", "Gprog": "gprog"}
	seen := map[string]bool{}
	for _, dir := range []string{"../handler", "../server"} {
		err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return nil
			}
			f, err := parser.ParseFile(token.NewFileSet(), path, nil, 0)
			if err != nil {
				return err
			}
			ast.Inspect(f, func(n ast.Node) bool {
				call, ok := n.(*ast.CallExpr)
				if !ok {
					return true
				}
				method, ok := call.Fun.(*ast.SelectorExpr)
				if !ok {
					return true
				}
				client, ok := method.X.(*ast.SelectorExpr)
				if !ok {
					return true
				}
				service := fields[client.Sel.Name]
				if service == "" {
					return true
				}
				registered := false
				for _, m := range calls[service] {
					if m == method.Sel.Name {
						registered = true
					}
				}
				if !registered {
					t.Errorf("register downstream call and error mappings: %s.%s (%s)", service, method.Sel.Name, path)
				}
				seen[service+"."+method.Sel.Name] = true
				return true
			})
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	for service, methods := range calls {
		for _, method := range methods {
			if !seen[service+"."+method] {
				t.Errorf("obsolete downstream call: %s.%s", service, method)
			}
		}
	}
}

func TestCasdoorCallsMustBeRegistered(t *testing.T) {
	var calls struct {
		SDK   map[string]string `json:"sdk"`
		Paths map[string]string `json:"paths"`
	}
	if err := json.Unmarshal(casdoorCallsJSON, &calls); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, dir := range []string{"../handler", "../server"} {
		err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return nil
			}
			f, err := parser.ParseFile(token.NewFileSet(), path, nil, 0)
			if err != nil {
				return err
			}
			sdkAlias := ""
			for _, imp := range f.Imports {
				p, _ := strconv.Unquote(imp.Path.Value)
				if p == "github.com/casdoor/casdoor-go-sdk/casdoorsdk" {
					sdkAlias = "casdoorsdk"
					if imp.Name != nil {
						sdkAlias = imp.Name.Name
					}
				}
			}
			ast.Inspect(f, func(n ast.Node) bool {
				call, ok := n.(*ast.CallExpr)
				if !ok {
					return true
				}
				method, ok := call.Fun.(*ast.SelectorExpr)
				if !ok {
					return true
				}
				client, isIdent := method.X.(*ast.Ident)
				isSDK := isIdent && sdkAlias != "" && client.Name == sdkAlias
				if isSDK {
					if calls.SDK[method.Sel.Name] == "" {
						t.Errorf("register Casdoor SDK call and errors: %s (%s)", method.Sel.Name, path)
					}
					seen["sdk:"+method.Sel.Name] = true
				}
				arg := -1
				if isSDK && method.Sel.Name == "GetUrl" {
					arg = 0
				}
				if method.Sel.Name == "callCasdoorEmailAPI" {
					arg = 1
				}
				if arg >= 0 && len(call.Args) > arg {
					literal, ok := call.Args[arg].(*ast.BasicLit)
					if !ok {
						t.Errorf("Casdoor endpoint must be explicitly registered (%s)", path)
						return true
					}
					endpoint, err := strconv.Unquote(literal.Value)
					if err != nil || calls.Paths[endpoint] == "" {
						t.Errorf("register Casdoor endpoint and errors: %s (%s)", endpoint, path)
					}
					seen["path:"+endpoint] = true
				}
				return true
			})
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	for kind, group := range map[string]map[string]string{"sdk": calls.SDK, "path": calls.Paths} {
		for call, operation := range group {
			if !seen[kind+":"+call] {
				t.Errorf("obsolete Casdoor call: %s", call)
			}
			if operation == "local" || operation == "transport" {
				continue
			}
			registered := false
			for _, e := range Entries {
				if e.Source != "casdoor" {
					continue
				}
				for _, m := range e.Methods {
					if m == operation {
						registered = true
					}
				}
			}
			if !registered {
				t.Errorf("Casdoor operation has no reviewed error mappings: %s", operation)
			}
		}
	}
}
