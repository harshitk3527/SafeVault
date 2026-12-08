# SafeVault

SafeVault is an encrypted notebook for credentials, environment files, private notes, and other sensitive records. Google sign-in identifies an account; a separate notebook password unlocks its contents. The browser encrypts and decrypts note data. The backend stores account state, dashboard metadata, key envelopes, and ciphertext, but does not decrypt notebooks.

## Architecture

```text
Browser (React, JavaScript)
  ├─ Google sign-in ────────────────┐
  ├─ Authenticated API requests ────┼── Go API (Gin) ── MongoDB replica set
  └─ Crypto worker                  │       ├─ OAuth, sessions, CSRF
       ├─ Argon2id key derivation    │       ├─ ownership and revision checks
       └─ AES-256-GCM                │       └─ encrypted data persistence
                                     └── Google OpenID Connect
```

### Browser and cryptography

The React application handles navigation, forms, and local workspace state. Its API client validates server responses, includes session cookies, attaches CSRF tokens to writes, and coordinates refresh across tabs. Account and vault data are kept in memory; browser storage is limited to non-secret preferences.

Each notebook has an independent random key protected by a password-derived key using Argon2id. A dedicated Web Worker performs key derivation and AES-256-GCM operations. Note and key-envelope authentication data binds ciphertext to the authenticated user, notebook or note ID, crypto version, and revision. Plaintext is available only in the unlocked browser session; locking terminates the worker and clears workspace state on a best-effort basis.

### API and persistence

The Go service is a modular monolith. Gin middleware applies request limits, origin and CSRF checks, authentication, rate limits, deadlines, and structured logging. Authentication uses Google OIDC, short-lived access JWTs, and opaque rotating refresh tokens backed by MongoDB sessions. API handlers validate IDs, payload sizes, revisions, and ownership before repository operations. Compare-and-set revisions prevent silent overwrites.

MongoDB stores users, notebooks, notes, sessions, refresh-token state, and short-lived OAuth transactions. Notebook dashboard fields remain plaintext so the service can list and paginate notebooks; note content and notebook keys are stored only as encrypted payloads. See the [backend architecture](backend/docs/ARCHITECTURE.md), [frontend architecture](frontend/docs/ARCHITECTURE.md), and [cryptographic contract](backend/docs/CRYPTO_SPEC.md) for details.

## Repository layout

| Path                              | Responsibility                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------- |
| [`backend/`](backend/README.md)   | Go API, authentication, persistence, API contract, and backend verification           |
| [`frontend/`](frontend/README.md) | Browser application, cryptography, UI, and browser/unit tests                         |
| `backend/docs/`                   | Backend architecture, cryptographic contract, threat model, and OpenAPI specification |
| `frontend/docs/`                  | Frontend architecture, API integration, cryptographic contract, and threat model      |

## Local development

Start the backend and frontend using their setup guides:

1. Configure and run the [backend](backend/README.md#run-locally), including MongoDB and Google OAuth settings.
2. Configure and run the [frontend](frontend/README.md#local-development) at `http://localhost:5173`.
3. Use `localhost` consistently for the frontend and API origins so the local cookie flow works.

Keep backend secrets in backend configuration. Never put API credentials, notebook passwords, or real user data in source control or test fixtures.
