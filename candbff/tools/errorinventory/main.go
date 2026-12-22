// Command errorinventory reports error constructors reachable from CandBFF's RPC calls.
// It never assigns or changes public error numbers. Review the report before registering errors.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strconv"
	"strings"
)

var fields = map[string]string{"Gcc": "gcc", "Creds": "gcreds", "Gexam": "gexam", "Lms": "glms", "Mall": "gmall", "Gmbr": "gmbr", "Gmid": "gmid", "Gmsg": "gmsg", "Gpay": "gpay", "Gprog": "gprog"}

type entry struct {
	Service  string `json:"service"`
	Method   string `json:"method"`
	Status   string `json:"status"`
	Template string `json:"template"`
	Evidence string `json:"evidence"`
}
type report struct {
	Calls      map[string][]string `json:"calls"`
	Errors     []entry             `json:"errors"`
	Unresolved []string            `json:"unresolved"`
}
type function struct {
	decl    *ast.FuncDecl
	file    string
	imports map[string]string
}

func scan(root string, visit func(string, *ast.File, *token.FileSet)) {
	fset := token.NewFileSet()
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if d.Name() == "vendor" || d.Name() == "node_modules" || d.Name() == ".git" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") || strings.HasSuffix(path, ".pb.go") {
			return nil
		}
		file, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			return err
		}
		visit(path, file, fset)
		return nil
	})
	if err != nil {
		panic(err)
	}
}
func name(expr ast.Expr) string {
	switch x := expr.(type) {
	case *ast.Ident:
		return x.Name
	case *ast.SelectorExpr:
		return name(x.X) + "." + x.Sel.Name
	}
	return ""
}
func literal(expr ast.Expr) string {
	if x, ok := expr.(*ast.BasicLit); ok && x.Kind == token.STRING {
		s, _ := strconv.Unquote(x.Value)
		return s
	}
	return "<dynamic>"
}
func main() {
	upstream := flag.String("upstream", "../../cftptest", "microservice source root")
	casdoor := flag.String("casdoor", "", "optional Casdoor source root")
	bff := flag.String("bff", ".", "CandBFF root")
	out := flag.String("out", "", "JSON report path (otherwise stdout)")
	check := flag.Bool("check", false, "compare semantic inventory against -out without writing")
	flag.Parse()
	r := report{Calls: map[string][]string{}, Errors: []entry{}, Unresolved: []string{}}
	called := map[string]map[string]bool{}
	scan(*bff, func(path string, file *ast.File, _ *token.FileSet) {
		if strings.Contains(filepath.ToSlash(path), "/tools/") {
			return
		}
		ast.Inspect(file, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			recv, ok := sel.X.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			service := fields[recv.Sel.Name]
			if service != "" {
				if called[service] == nil {
					called[service] = map[string]bool{}
				}
				called[service][sel.Sel.Name] = true
			}
			return true
		})
	})
	if *casdoor != "" {
		called["casdoor"] = map[string]bool{}
		for _, method := range []string{"GetUser", "UpdateUser", "UploadResource", "SetPassword", "GetOrganization", "GetApplication", "SendVerificationCode", "VerifyCode", "ResetEmailOrPhone", "GetOAuthToken"} {
			called["casdoor"][method] = true
		}
	}
	for service, methods := range called {
		index := map[string][]function{}
		positions := map[*ast.FuncDecl]*token.FileSet{}
		root := filepath.Join(*upstream, service)
		if service == "casdoor" {
			root = *casdoor
		}
		scan(root, func(path string, file *ast.File, fset *token.FileSet) {
			imports := map[string]string{}
			for _, imp := range file.Imports {
				p, _ := strconv.Unquote(imp.Path.Value)
				alias := filepath.Base(p)
				if imp.Name != nil {
					alias = imp.Name.Name
				}
				imports[alias] = p
			}
			for _, decl := range file.Decls {
				if fn, ok := decl.(*ast.FuncDecl); ok {
					index[fn.Name.Name] = append(index[fn.Name.Name], function{fn, path, imports})
					positions[fn] = fset
				}
			}
		})
		for method := range methods {
			r.Calls[service] = append(r.Calls[service], method)
			rootDir := "/server/"
			if service == "casdoor" {
				rootDir = "/controllers/"
			}
			roots := []function{}
			for _, fn := range index[method] {
				if strings.Contains(filepath.ToSlash(fn.file), rootDir) {
					roots = append(roots, fn)
				}
			}
			if len(roots) == 0 {
				r.Unresolved = append(r.Unresolved, service+"."+method+": implementation not found")
				continue
			}
			seen := map[*ast.FuncDecl]bool{}
			var walk func(function)
			walk = func(fn function) {
				if seen[fn.decl] {
					return
				}
				seen[fn.decl] = true
				ast.Inspect(fn.decl.Body, func(n ast.Node) bool {
					call, ok := n.(*ast.CallExpr)
					if !ok {
						return true
					}
					callee := name(call.Fun)
					if sel, ok := call.Fun.(*ast.SelectorExpr); ok && fn.imports[name(sel.X)] == "google.golang.org/grpc/status" {
						callee = "status." + sel.Sel.Name
					}
					if service == "casdoor" && (callee == "c.T" || callee == "i18n.Translate") {
						arg := 0
						if callee == "i18n.Translate" {
							arg = 1
						}
						if len(call.Args) > arg && literal(call.Args[arg]) != "<dynamic>" {
							rel, _ := filepath.Rel(root, fn.file)
							pos := positions[fn.decl].Position(call.Pos())
							r.Errors = append(r.Errors, entry{service, method, "translation", literal(call.Args[arg]), fmt.Sprintf("casdoor/%s:%d (%s)", filepath.ToSlash(rel), pos.Line, fn.decl.Name.Name)})
						}
					}
					if callee == "status.Error" || callee == "status.Errorf" || callee == "fmt.Errorf" || callee == "errors.New" {
						idx := 0
						code := "wrapped"
						if strings.HasPrefix(callee, "status.") {
							idx = 1
							if len(call.Args) > 0 {
								code = name(call.Args[0])
							}
						}
						if len(call.Args) > idx {
							rel, _ := filepath.Rel(*upstream, fn.file)
							pos := positions[fn.decl].Position(call.Pos())
							r.Errors = append(r.Errors, entry{service, method, code, literal(call.Args[idx]), fmt.Sprintf("%s:%d (%s)", filepath.ToSlash(rel), pos.Line, fn.decl.Name.Name)})
						}
					}
					var targets []function
					switch x := call.Fun.(type) {
					case *ast.Ident:
						for _, target := range index[x.Name] {
							if filepath.Dir(target.file) == filepath.Dir(fn.file) {
								targets = append(targets, target)
							}
						}
					case *ast.SelectorExpr:
						alias := name(x.X)
						importPath, isPackage := fn.imports[alias]
						for _, target := range index[x.Sel.Name] {
							if isPackage {
								localImport := strings.TrimPrefix(importPath, "github.com/casdoor/")
								if strings.HasPrefix(localImport, service+"/") && strings.HasSuffix(filepath.ToSlash(filepath.Dir(target.file)), localImport) {
									targets = append(targets, target)
								}
							} else if filepath.Dir(target.file) == filepath.Dir(fn.file) {
								targets = append(targets, target)
							}
						}
					}
					for _, target := range targets {
						walk(target)
					}
					return true
				})
			}
			for _, fn := range roots {
				walk(fn)
			}
		}
		sort.Strings(r.Calls[service])
	}
	sort.Slice(r.Errors, func(i, j int) bool {
		a, b := r.Errors[i], r.Errors[j]
		return a.Service+"/"+a.Method+"/"+a.Evidence < b.Service+"/"+b.Method+"/"+b.Evidence
	})
	sort.Strings(r.Unresolved)
	if *check {
		data, err := os.ReadFile(*out)
		if err != nil {
			panic(err)
		}
		var previous report
		if err := json.Unmarshal(data, &previous); err != nil {
			panic(err)
		}
		if !reflect.DeepEqual(previous.Calls, r.Calls) || !reflect.DeepEqual(semanticErrors(previous), semanticErrors(r)) || !reflect.DeepEqual(previous.Unresolved, r.Unresolved) {
			fmt.Fprintln(os.Stderr, "downstream error inventory changed: review source changes, register mappings and translations, then update the snapshot; do not renumber existing codes")
			os.Exit(1)
		}
		fmt.Println("downstream error inventory is current")
		return
	}
	data, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		panic(err)
	}
	data = append(data, '\n')
	if *out == "" {
		fmt.Print(string(data))
	} else if err := os.WriteFile(*out, data, 0644); err != nil {
		panic(err)
	}
}

// Source line movements alone do not change the public mapping contract.
func semanticErrors(r report) map[string]bool {
	result := map[string]bool{}
	for _, e := range r.Errors {
		result[e.Service+"\x00"+e.Method+"\x00"+e.Status+"\x00"+e.Template] = true
	}
	return result
}
