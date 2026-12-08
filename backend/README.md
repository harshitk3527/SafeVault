# SafeVault Backend

SafeVault stores encrypted notebooks and notes for Google-authenticated users. The Go 1.27.4 API uses Gin, the official MongoDB Go Driver v2, Google OpenID Connect, HS256 JWT access tokens, opaque rotating refresh tokens, and structured slog logging. A React client can implement the browser workflow using the [OpenAPI contract](docs/openapi.yaml) and [cryptographic specification](docs/CRYPTO_SPEC.md).

## Architecture

The backend is a modular monolith: one Go HTTP process wires together configuration, Gin routes and middleware, authentication services, and MongoDB repositories. The request path is ingress → middleware → route handler → validation and authorization → database operation. Middleware provides request IDs, security headers, origin and CSRF enforcement, authentication, rate limits, deadlines, recovery, and structured logs. Handlers return stable API error codes and avoid exposing internal errors or raw request data.

Google OIDC establishes account identity. The callback validates the provider response and consumes a short-lived, browser-bound OAuth transaction. The service then issues a short-lived access JWT and a separate opaque refresh token. Refresh-token hashes and session state live in MongoDB; rotation, reuse detection, and revocation constrain session access. Protected requests check both the token and active session state.

The API enforces user and notebook ownership, payload limits, schema constraints, and optimistic concurrency revisions. It stores notebook metadata and encrypted key envelopes, and treats note ciphertext as opaque data. Encryption and password-based key derivation run in the browser, not in this service. MongoDB indexes and transactions enforce uniqueness, quotas, token rotation, and parent-child notebook/note operations. The detailed flow and collections are documented in [Architecture](docs/ARCHITECTURE.md); endpoint shapes are in the [OpenAPI contract](docs/openapi.yaml).

## Run locally

Install Go 1.27.4. Use a MongoDB Atlas cluster and a Google OAuth web application client.

1. In Atlas, create a database user with `readWrite` on `safevault` or the database named in `MONGODB_DATABASE`. Allow your development machine under **Network Access**. In **Connect → Drivers → Go**, copy the `mongodb+srv://` URI and supply the database user's password. Percent-encode reserved URI characters in the password. [Atlas driver setup](https://www.mongodb.com/docs/atlas/driver-connection/)
2. In Google Cloud, configure the Auth Platform branding, audience, and consent screen. Add your Google account as a test user if the app is external and in testing. Create an OAuth client of type **Web application**. Register `http://localhost:8080/api/v1/auth/google/callback` as an **Authorized redirect URI**. For production, register the exact HTTPS callback for your API origin. [Google OAuth web server setup](https://developers.google.com/identity/protocols/oauth2/web-server)
3. Copy `.env.example` to `.env`. Fill `MONGODB_URI`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET`. Set `JWT_SECRET` and `CSRF_SECRET` to two separately generated values. Use the development database and credentials locally.

On Windows with PowerShell 7:

```powershell
Copy-Item .env.example .env
1..2 | ForEach-Object { [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) }
# Fill the entries in .env, then run the remaining commands.
Get-Content -LiteralPath .env | ForEach-Object {
    if ($_ -match '^([A-Z][A-Z0-9_]*)=(.*)$') {
        [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process')
    }
}
go run ./cmd/server
```

With a POSIX shell:

```sh
cp .env.example .env
openssl rand -base64 32
openssl rand -base64 32
# Fill the entries in .env, then run the remaining commands.
set -a
. ./.env
set +a
go run ./cmd/server
```

In a second terminal, check `http://localhost:8080/health` and `http://localhost:8080/ready` with `curl` (`curl.exe` on Windows). Keep browser URLs consistently on `localhost` for local cookies. The dashboard destination comes from `FRONTEND_URL`. If sourcing the file in a POSIX shell, quote any values containing shell metacharacters.

### Optional local replica set

Docker with Compose v2.24 or later can provide an isolated replica set for development and CI. It uses a persistent volume and publishes its ports only on loopback. Leave `MONGODB_URI` blank in the optional Compose environment so the container uses the private replica-set address. To run both services locally, use `docker compose up --build -d`. To run the Go process on the host with Docker providing only MongoDB:

```sh
docker compose up -d mongo mongo-init
test "$(docker wait "$(docker compose ps -aq mongo-init)")" = 0
make run
```

`make run` reads a shell-compatible `.env` and supplies the local direct replica-set URI when the field is blank. Quote any shell metacharacters in manually edited values. Keep the browser URLs consistently on `localhost` for local cookies. The frontend dashboard URL comes from `FRONTEND_URL`.

## Configuration and deployment

| Settings                                                                                                                                                            | Purpose                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`, `APP_NAME`, `PORT`, `PUBLIC_API_URL`, `FRONTEND_URL`                                                                                                     | Application mode, name, listening port, public API origin, and frontend origin.                                                     |
| `MONGODB_URI`, `MONGODB_DATABASE`, `MONGODB_CONNECT_TIMEOUT_SECONDS`, `MONGODB_OPERATION_TIMEOUT_SECONDS`                                                           | Replica-set connection, database, and deadlines. Each request has the operation deadline.                                           |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `OAUTH_STATE_TTL_SECONDS`                                                                        | Web client credentials, exact callback, and browser-bound OAuth flow lifetime.                                                      |
| `JWT_SECRET`, `JWT_ISSUER`, `JWT_AUDIENCE`, `CSRF_SECRET`                                                                                                           | Two distinct, padded Base64 keys with at least 32 random bytes each, plus JWT issuer and audience.                                  |
| `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_SECONDS`, `SESSION_MAX_AGE_SECONDS`                                                                                  | Defaults and maximums are 300, 900, and 28800 seconds respectively.                                                                 |
| `COOKIE_SECURE`, `COOKIE_SAME_SITE`, `CORS_ALLOWED_ORIGINS`, `TRUSTED_PROXIES`                                                                                      | Host-only cookies, fixed Lax mode, comma-separated origins and trusted IPs/CIDRs. An empty proxy list trusts no forwarding headers. |
| `MAX_REQUEST_BODY_BYTES`, `MAX_NOTE_CIPHERTEXT_BYTES`, `MAX_NOTEBOOKS_PER_USER`, `MAX_NOTES_PER_NOTEBOOK`                                                           | JSON, decoded ciphertext, and storage quotas.                                                                                       |
| `DEFAULT_PAGE_SIZE`, `MAX_PAGE_SIZE`                                                                                                                                | Default 20 items, at most 100.                                                                                                      |
| `RATE_LIMIT_REQUESTS_PER_MINUTE`, `AUTH_RATE_LIMIT_REQUESTS_PER_MINUTE`, `USER_RATE_LIMIT_REQUESTS_PER_MINUTE`                                                      | General IP, authentication IP and authenticated-user limits.                                                                        |
| `HTTP_READ_HEADER_TIMEOUT_SECONDS`, `HTTP_READ_TIMEOUT_SECONDS`, `HTTP_WRITE_TIMEOUT_SECONDS`, `HTTP_IDLE_TIMEOUT_SECONDS`, `SHUTDOWN_TIMEOUT_SECONDS`, `LOG_LEVEL` | Server deadlines, graceful shutdown, and slog verbosity.                                                                            |

For container hosting, build the supplied Dockerfile and pass settings through the host’s secret and environment management. Set `APP_ENV=production`, `COOKIE_SECURE=true`, explicit HTTPS origins, and the production Google redirect. Use MongoDB with a replica set or compatible sharded cluster, database-scoped credentials that can create the listed indexes at startup, authenticated network access, and TLS. Terminate HTTPS at the hosting ingress. Configure only actual ingress proxies as trusted, and ensure they overwrite untrusted forwarding headers. Use `/health` for process liveness and `/ready` for MongoDB readiness. Startup also requires Google OIDC discovery. Deploy the frontend on the API origin through a proxy or on a sibling same-site HTTPS domain. Unrelated hosting domains can fail with browser Lax-cookie rules.

### Vercel and Atlas

Use Vercel’s native Go backend support with the repository root as the project root. SafeVault uses `go.mod` and the `cmd/server/main.go` layout shown in Vercel’s Go starter. Vercel supplies `PORT` for the HTTP process. [Vercel Go API starter](https://vercel.com/templates/backend/go-api-starter)

Set the production environment variables in Vercel, including the Atlas `MONGODB_URI`, separate JWT and CSRF secrets, and the exact public HTTPS origins. Configure Atlas to allow the Vercel deployment's outbound connectivity according to your network setup. Register the exact public API callback in Google Cloud. Use one public HTTPS origin or sibling domains on the same site for the frontend and API so the cookie and CSRF flow works in the browser. Preview deployments need their own explicitly configured origins and callback if they will use Google login. In-memory limits apply per Vercel instance.

## Browser integration

- Navigate to `/api/v1/auth/google` in the top-level browser context. After Google verifies the account, the callback sets the two HttpOnly cookies and redirects to `FRONTEND_URL/dashboard`.
- Use `fetch(url, { credentials: "include" })`. Fetch `GET /api/v1/auth/csrf`, keep the token in memory, and send it as `X-CSRF-Token` with each `POST`, `PATCH`, `PUT`, and `DELETE`. Ensure the browser sends an allowed Origin. The CSRF endpoint can use a valid refresh cookie after the access cookie expires.
- Use `GET /api/v1/auth/me` for the stable internal user ID required by AAD. Access expires within five minutes and each refresh cookie expires within fifteen minutes. Refresh on demand during active use. Coordinate with a shared Web Lock across tabs and a single in-flight refresh per page. While holding the lock, recheck the original request or `/auth/me` so a waiting tab can use a successor already set by another tab. Retry a protected request once after refresh. Used refresh tokens trigger session revocation, including on concurrent reuse. Treat a failed or ambiguous refresh as requiring a fresh Google sign-in and clear decrypted state.
- Create notebook and note UUIDs before encryption. Use an independent random notebook key per notebook and keep passwords, plaintext keys, and decrypted content in memory. Lock at five minutes of inactivity and whenever switching notebooks. Clear decrypted state when logging out or losing the session. Keep the browser lock independent of API authentication.
- Validate encrypted payloads and KDF limits before use, including the IDs and revisions used in AAD. The notebook list returns plaintext dashboard metadata. Retrieve a notebook to obtain its envelope. Rewrap the existing notebook key to change the password. Notes are opaque payloads containing the complete user-visible record. Search, sort by encrypted fields, and filter note types locally after decryption.
- For updates, send the currently stored revision as `expectedRevision` or `expectedKeyRevision` and encrypt with the next revision in AAD. On `409 REVISION_CONFLICT`, retrieve the new record and build a fresh mutation if the user still wants it. Note deletion accepts `expectedRevision` as a query parameter. Pagination returns a feed ordered by timestamp and ID. Writes during traversal can move records, so deduplicate by ID and reload for a fresh view.

## Endpoints

All rows except health and readiness begin with `/api/v1`. The [OpenAPI document](docs/openapi.yaml) includes parameters and response schemas.

| Route                                                             | Methods            |
| ----------------------------------------------------------------- | ------------------ |
| `/health`, `/ready`                                               | GET                |
| `/auth/google`, `/auth/google/callback`, `/auth/csrf`, `/auth/me` | GET                |
| `/auth/refresh`, `/auth/logout`, `/auth/logout-all`               | POST               |
| `/sessions`                                                       | GET                |
| `/sessions/{sessionId}`                                           | DELETE             |
| `/notebooks`                                                      | GET, POST          |
| `/notebooks/{notebookId}`                                         | GET, PATCH, DELETE |
| `/notebooks/{notebookId}/key`                                     | PUT                |
| `/notebooks/{notebookId}/notes`                                   | GET, POST          |
| `/notebooks/{notebookId}/notes/{noteId}`                          | GET, PUT, DELETE   |

## Repository and verification

```text
cmd/server/             startup, wiring, and shutdown
internal/api/           Gin routes, middleware, responses, DTO validation
internal/auth/          OIDC, JWT, CSRF, session orchestration
internal/config/        validated environment configuration
internal/database/      BSON models, indexes, queries, and transactions
tests/integration/      HTTP and replica-set integration tests
tests/fixtures/         dummy interoperability vectors and verification
docs/                   API, architecture, crypto, and threat model
.github/workflows/      verification and image build
```

```sh
go mod tidy
go fmt ./...
go vet ./...
go test -race ./...
make test-integration
go run golang.org/x/vuln/cmd/govulncheck@v1.10.0 ./...
docker build -t safevault:local .
```

Integration tests require `SAFEVAULT_TEST_MONGODB_URI` or the development replica set used by `make test-integration`. They create and drop uniquely named test databases. Use a dedicated MongoDB deployment for tests. `make build`, `make lint`, `make docker-up`, and `make docker-down` provide additional shortcuts.

See [Architecture](docs/ARCHITECTURE.md), [Threat model](docs/THREAT_MODEL.md), and [Security](SECURITY.md). Dashboard metadata and traffic patterns are visible to the service. In-memory rate limits apply per instance. Database backups can retain deleted encrypted records. Schedule an independent review of the backend, frontend, and deployment before storing real financial credentials.
