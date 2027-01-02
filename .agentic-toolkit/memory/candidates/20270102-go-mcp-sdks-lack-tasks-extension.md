---
about: "neither Go MCP SDK implements the MCP Tasks extension (io.modelcontextprotocol/tasks) that the ask spike speaks"
saw:
  - source/server/go.mod
  - source/server/internal/sessions/server.go
---

Read in the module sources, not in the repository, which requires no MCP SDK.

- `github.com/modelcontextprotocol/go-sdk@v1.9.1`: no task types or `tasks/*` methods in `mcp/`;
  `ROADMAP.md:28` lists SEP-1686 tasks as not done. It has `AddReceivingCustomMethod`
  (`mcp/server.go:2601`) and `ServerCapabilities.AddExtension` (`mcp/protocol.go:2387`).
- `github.com/mark3labs/mcp-go@v1.10.0`: implements the 2025-11-25 experimental tasks
  (`tasks/get|list|result|cancel`, `mcp/types.go:106-120`; `CreateTaskResult{Task}` with a nested
  `task` field) and has no `tasks/update`.
- The spike `spikes/ask-over-mcp/main.go` (branch `origin/claude/project-thread-kc5aeb`) is hand-written
  JSON-RPC: `resultType: "task"`, flat task fields, answer inline in `tasks/get`.
- `go.vipengele.org` has `postgres` (v0.2.2, with `migrate`) and no `mcp` module (404).
