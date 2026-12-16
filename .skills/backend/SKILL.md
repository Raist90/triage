---
name: backend
description: Use when editing the Go sidecar under backend/ — package boundaries, Huma route registration and input struct tags, the error envelope, the hand-rolled GraphQL client, REST + ETag for diffs, the plugin interface, and the Go type → openapi.json → src/lib/generated contract ritual.
---

# Backend

Go module in `backend/` (`github.com/Raist90/triage/backend`). One provider per
package; `internal/api` orchestrates and never talks to HTTP providers inline.

## Package map

| Path                 | Owns                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------- |
| `cmd/triage-server/` | config load, token resolution, handshake, HTTP server                                       |
| `internal/api/`      | Huma operations, request/response structs, error envelope, MCP route                        |
| `internal/gql/`      | hand-rolled GraphQL client (`POST` + JSON, no deps)                                         |
| `internal/github/`   | GraphQL queries, REST diffs, types                                                          |
| `internal/linear/`   | Linear queries, issue linking                                                               |
| `internal/diff/`     | unified-diff splitting + `sem` annotations                                                  |
| `internal/plugin/`   | plugin interface + registry                                                                 |
| `internal/actions/`  | artifact store — see `skill://actions`                                                   |
| `internal/mcp/`      | JSON-RPC subset, tool dispatch, stdio bridge                                                 |
| `internal/contextstore/` | per-PR context entries, caps and atomic writes                                           |
| `internal/runtimefile/` | `~/.triage/runtime.json` handshake lifecycle                                             |
| `internal/review/`   | review brief, guide, types, sanitize, guidelines, sem — see `skill://actions`       |
| `internal/worktree/` | disposable git worktrees — see `skill://actions`                                     |
| `internal/cache/`    | on-disk cache, TTL, invalidation — see `skill://config-cache`                               |
| `internal/config/`   | the single source of truth for app settings — see `skill://config-cache`                    |

## Go conventions

- Go module in `backend/`. `go vet` clean, `gofmt` formatting.
- Standard library `net/http` with `http.ServeMux`, routed by Huma (`humago`
  adapter). No other web framework or router.
- JSON in, JSON out. Errors as `{"error":{"code":"...","message":"..."}}` with
  meaningful HTTP status codes. Never leak tokens or raw provider responses.
- GraphQL: use `internal/gql`, a tiny hand-rolled `POST` client. No GraphQL
  client dependency. Queries as raw strings, variables as typed structs.
- REST is used only where GraphQL can't do the job — PR diffs and file lists.
  Use `ETag`/`If-None-Match` there.
- Context everywhere; honor cancellation; set HTTP timeouts.
- One provider per package (`internal/github`, `internal/linear`); `internal/api`
  orchestrates and never talks to HTTP providers inline.
- Personal tool, single account. Identity comes from GitHub's `viewer` query.

Verification: `cd backend && go build ./... && go vet ./... && go test ./...`.

## API contract

The Go types are the contract. There is no hand-written TypeScript mirror.

```
backend/internal/api (Huma operations + response structs)
   → openapi.json          (`make spec`)
   → src/lib/generated     (`make types`, @hey-api/openapi-ts)
   → src/lib/types.ts      (facade: aliases + non-OpenAPI shapes)
```

- Every route is one `huma.Register` call in `internal/api/routes.go` with a
  typed input struct. Path patterns, numbers, enums and body fields are tags on
  that struct; do not hand-parse path or query values in handlers.
- Response bodies come from provider structs (`github.PR`, `diff.File`,
  `review.Review`, `actions.Artifact`) plus the API wrappers in
  `internal/api/types.go`. Enum tags on a field are what make the generated type
  a union, so add `enum:"..."` when the webview narrows a value. `doc` tags
  become JSDoc in the generated types.
- Schema names come from the Go type name with the first letter capitalized.
  Two types with the same name in different packages collide, so keep names
  distinct (`diff.FileReview` vs `review.Review`) and check the generated
  `openapi.json` diff.
- Errors use one envelope. `apiError` in `internal/api/errors.go` implements
  `huma.StatusError` and is installed as `huma.NewError`, so validation failures
  and handler errors share the codes the webview already maps.
- `POST /mcp/rpc` is the hand-written route: harnesses call it, not the
  webview, and the OpenAPI document is not an MCP schema. It is registered on
  the mux directly and is not part of `openapi.json`.
- The spec is generated by `triage-server -openapi`, which binds no port and
  needs no config, token or provider credentials. Huma's own `/openapi`, `/docs`
  and `/schemas` routes are disabled.
- Regenerate after any request or response change, and commit both
  `openapi.json` and `src/lib/generated`. `make verify-api` fails when they are
  stale.

## Plugin system

`internal/plugin` defines the contract:

```go
type Plugin interface {
    Name() string
    ResolveLink(pr PR) (*Link, error) // regex-based for now
    Enrich(ctx context.Context, link Link) (*Metadata, error)
}
```

- MVP: one in-repo plugin, `linear`, linking PRs to issues via a regex on the
  **branch name** (e.g. `eng-123-some-slug` → `ENG-123`). Manual linking is not
  in scope yet.
- Plugins are registered explicitly in `internal/plugin/registry.go`. No
  reflection, no dynamic loading.
- To keep the path to external plugins open: plugins only depend on types from
  `internal/plugin` (never on `internal/api`), and their config lives in their own
  struct inside `internal/config`. No global state, no direct filesystem or
  network calls outside the plugin's own client.
- Do not build a plugin SDK, manifest format or loader until a second plugin
  exists. The interface is the boundary; the seams are enough.
