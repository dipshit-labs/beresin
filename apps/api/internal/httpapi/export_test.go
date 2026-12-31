package httpapi

import (
	"io/fs"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

// CompileWorkerContract lets router tests validate wire results against the local canonical schemas.
func CompileWorkerContract(contracts fs.FS, ref string) (*jsonschema.Schema, error) {
	compiler, err := internalSchemaCompiler(contracts)
	if err != nil {
		return nil, err
	}
	return compiler.Compile(contractSchemasRoot + ref)
}
