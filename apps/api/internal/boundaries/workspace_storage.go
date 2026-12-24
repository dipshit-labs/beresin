package boundaries

import (
	"fmt"

	"github.com/google/uuid"
)

// WorkspaceStorageKey preserves existing live keys and isolates each demo reset's uploads.
func WorkspaceStorageKey(root, scope string, workspace uuid.UUID, generation *uuid.UUID, path string) string {
	if generation != nil {
		return DemoStoragePrefix(root, workspace, *generation) + scope + "/" + path
	}
	return fmt.Sprintf("%s/%s/%s/%s", root, scope, workspace, path)
}

func DemoStoragePrefix(root string, workspace, generation uuid.UUID) string {
	return fmt.Sprintf("%s/demo/%s/%s/", root, workspace, generation)
}
