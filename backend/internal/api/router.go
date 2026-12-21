package api

import (
	"crypto/sha256"
	"crypto/subtle"
	"log/slog"
	"net/http"
	"strings"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/briefstore"
	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/checkpoint"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/contextstore"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/mcp"
	"github.com/Raist90/triage/backend/internal/rebase"
	"github.com/Raist90/triage/backend/internal/worktree"
	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"
)

// apiTitle and apiVersion identify the generated OpenAPI document. Bump the
// version when the response shapes change; the spec is committed and diffed.
const (
	apiTitle   = "Triage"
	apiVersion = "0.5.0"
)

// allowedOrigins are the only origins the webview can use: the Vite dev server
// and the two Tauri origins.
var allowedOrigins = map[string]struct{}{
	"http://localhost:1420":   {},
	"tauri://localhost":       {},
	"https://tauri.localhost": {},
}

// Server holds the dependencies handed to every handler.
type Server struct {
	rebaseDir    string
	rebaseDirErr error
	cfg          config.Config
	cache        *cache.Cache
	github       *github.Client
	artifacts    *actions.Store
	context      *contextstore.Store
	checkpoints  *checkpoint.Store
	briefs       *briefstore.Store
	worktrees    *worktree.Manager
	mcp          *mcp.Service
	token        [sha256.Size]byte
	logger       *slog.Logger
}

// NewServer builds the API server. token is the per-process bearer token; only
// its hash is retained.
func NewServer(cfg config.Config, c *cache.Cache, gh *github.Client, artifacts *actions.Store, contextStore *contextstore.Store, checkpointStore *checkpoint.Store, briefStore *briefstore.Store, worktrees *worktree.Manager, token string, logger *slog.Logger) *Server {
	if logger == nil {
		logger = slog.Default()
	}
	rebaseDir, rebaseErr := rebase.DefaultRunsDir()
	s := &Server{
		rebaseDir:    rebaseDir,
		rebaseDirErr: rebaseErr,
		cfg:          cfg,
		cache:        c,
		github:       gh,
		artifacts:    artifacts,
		context:      contextStore,
		checkpoints:  checkpointStore,
		briefs:       briefStore,
		worktrees:    worktrees,
		token:        sha256.Sum256([]byte(token)),
		logger:       logger,
	}
	s.mcp = s.newMCPService()
	return s
}

// Handler returns the fully wrapped HTTP handler: CORS, then bearer auth, then
// routing.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	s.api(mux)
	return cors(s.requireToken(s.withNotFound(mux)))
}

// withNotFound answers paths no operation registered with the shared error
// envelope, since net/http renders those as plain text. A catch-all "/" pattern
// would swallow the 405 ServeMux already computes for a known path, so the path
// is probed against every registered pattern instead.
func (s *Server) withNotFound(mux *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !pathKnown(mux, r) {
			writeError(w, http.StatusNotFound, codeNotFound, "route not found")
			return
		}
		mux.ServeHTTP(w, r)
	})
}

// probeMethods covers every method any route uses. A DELETE-only route is known
// only through its own method, so one probe method is not enough.
var probeMethods = []string{
	http.MethodGet,
	http.MethodPost,
	http.MethodDelete,
	http.MethodPut,
	http.MethodPatch,
}

// pathKnown reports whether any registered pattern matches the request path,
// whatever the method, so a wrong method still reaches ServeMux's 405. The probe
// carries no body: ServeMux only reads the method and URL.
func pathKnown(mux *http.ServeMux, r *http.Request) bool {
	for _, method := range probeMethods {
		probe := &http.Request{Method: method, URL: r.URL, Host: r.Host, Header: http.Header{}}
		if _, pattern := mux.Handler(probe); pattern != "" {
			return true
		}
	}
	return false
}

// OpenAPI returns the generated document. It registers the same operations as
// Handler and binds nothing, so `triage-server -openapi` can dump the contract
// without a port, a token or a config file.
func (s *Server) OpenAPI() *huma.OpenAPI {
	return s.api(http.NewServeMux()).OpenAPI()
}

// api builds the Huma instance on top of the given mux.
func (s *Server) api(mux *http.ServeMux) huma.API {
	// Every operation returns the same envelope, so Huma's error model is
	// replaced globally before the API is built. The schema follows the type
	// newError returns.
	huma.NewError = newError

	// The webview treats slices as arrays, never null. Go nil slices marshal as
	// null, so every handler that returns a list allocates it.
	huma.DefaultArrayNullable = false

	cfg := huma.DefaultConfig(apiTitle, apiVersion)
	cfg.Info.Description = "Local sidecar API for the Triage desktop app. Bearer token required on every route except GET /health."
	// The port is chosen at startup, so the server is described generically.
	cfg.Servers = []*huma.Server{{
		URL:         "http://127.0.0.1",
		Description: "Loopback sidecar; the real port is chosen at startup and sent in the handshake.",
	}}
	// The document is generated by `triage-server -openapi`, never served. No
	// runtime docs, schemas or spec routes.
	cfg.OpenAPIPath = ""
	cfg.DocsPath = ""
	cfg.SchemasPath = ""
	// Drop Huma's $schema property and Link transformer; the webview does not
	// use either, and they add noise to every generated type.
	cfg.CreateHooks = nil

	api := humago.New(mux, cfg)

	s.registerRoutes(api)
	// MCP is a JSON-RPC surface for local harnesses, not part of the webview
	// OpenAPI contract, so it is registered directly on the mux.
	mux.HandleFunc("POST /mcp/rpc", s.handleMCPRPC)

	return api
}

// requireToken enforces the bearer token on every route except GET /health. It
// compares fixed-size hashes so the comparison is constant time for any input
// length.
func (s *Server) requireToken(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && r.URL.Path == "/health" {
			next.ServeHTTP(w, r)
			return
		}

		provided := bearerToken(r.Header.Get("Authorization"))
		given := sha256.Sum256([]byte(provided))
		if subtle.ConstantTimeCompare(given[:], s.token[:]) != 1 {
			writeError(w, http.StatusUnauthorized, codeUnauthorized, "missing or invalid bearer token")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func bearerToken(header string) string {
	const prefix = "Bearer "
	if len(header) < len(prefix) || !strings.EqualFold(header[:len(prefix)], prefix) {
		return ""
	}
	return strings.TrimSpace(header[len(prefix):])
}

// cors answers preflights and adds headers only for the three known origins.
func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		_, allowed := allowedOrigins[origin]
		if allowed {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
		}

		if r.Method == http.MethodOptions {
			if allowed {
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
