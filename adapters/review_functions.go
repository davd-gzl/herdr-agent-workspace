// Parse Go source received over stdin. No packages from the review are loaded.
package main

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
)

type span struct {
	Name string `json:"name"`
	Line int    `json:"line"`
	End  int    `json:"end"`
}

func main() {
	var input map[string]string
	if json.NewDecoder(os.Stdin).Decode(&input) != nil {
		os.Exit(1)
	}
	result := map[string][]span{}
	for file, src := range input {
		set := token.NewFileSet()
		tree, err := parser.ParseFile(set, file, src, parser.SkipObjectResolution)
		if err != nil {
			continue
		}
		result[file] = []span{}
		for _, decl := range tree.Decls {
			f, ok := decl.(*ast.FuncDecl)
			if !ok || f.Body == nil {
				continue
			}
			name := f.Name.Name
			if f.Recv != nil && len(f.Recv.List) > 0 {
				recv := f.Recv.List[0].Type
				if ptr, ok := recv.(*ast.StarExpr); ok {
					recv = ptr.X
				}
				switch x := recv.(type) {
				case *ast.IndexExpr:
					recv = x.X
				case *ast.IndexListExpr:
					recv = x.X
				}
				if id, ok := recv.(*ast.Ident); ok {
					name = id.Name + "." + name
				}
			}
			result[file] = append(result[file], span{name, set.PositionFor(f.Pos(), false).Line, set.PositionFor(f.End(), false).Line})
		}
	}
	json.NewEncoder(os.Stdout).Encode(result)
}
