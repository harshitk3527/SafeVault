# Backend integration

Verified against the local SafeVault-backend checkout at commit `886daa6c23c97e96f35680da320d264196eac019`. Compared the README, OpenAPI and crypto specification with Gin routes, middleware, request inputs, database response DTOs, and cookie settings. [Backend repository](https://github.com/harshitk1607/SafeVault-backend)

| Method | Path                                          | Request and response                                                                   |
| ------ | --------------------------------------------- | -------------------------------------------------------------------------------------- |
| GET    | `/health`                                     | Liveness with `{ status: "ok" }`                                                       |
| GET    | `/ready`                                      | Mongo readiness with `{ status: "ready" }`                                             |
| GET    | `/api/v1/auth/google`                         | Top-level navigation, OAuth transaction cookie and 302                                 |
| GET    | `/api/v1/auth/google/callback`                | Provider redirect, sets cookies and redirects to configured dashboard                  |
| GET    | `/api/v1/auth/me`                             | Account ID, email, name, picture, createdAt, updatedAt, lastLoginAt                    |
| GET    | `/api/v1/auth/csrf`                           | `{ csrfToken }` via authenticated access or valid refresh session                      |
| POST   | `/api/v1/auth/refresh`                        | CSRF plus refresh cookie, rotates cookies, 204                                         |
| POST   | `/api/v1/auth/logout`                         | CSRF and browser session, clears cookies, 204                                          |
| POST   | `/api/v1/auth/logout-all`                     | Same contract, revokes all sessions for the account, 204                               |
| GET    | `/api/v1/sessions`                            | Page of ID, userAgent, createdAt, lastUsedAt, expiresAt                                |
| DELETE | `/api/v1/sessions/:sessionId`                 | Revokes the specified UUID, clears cookies if current session, 204                     |
| GET    | `/api/v1/notebooks`                           | Metadata page, includes ownership, timestamps and revisions                            |
| POST   | `/api/v1/notebooks`                           | UUID, name, description, icon, color and key envelope; returns full notebook, 201      |
| GET    | `/api/v1/notebooks/:notebookId`               | Metadata and key envelope                                                              |
| PATCH  | `/api/v1/notebooks/:notebookId`               | `expectedRevision` and metadata; returns metadata, increments metadata revision        |
| DELETE | `/api/v1/notebooks/:notebookId`               | Cascades to encrypted notes, 204                                                       |
| PUT    | `/api/v1/notebooks/:notebookId/key`           | `expectedKeyRevision` and key envelope; returns full notebook, increments key revision |
| GET    | `/api/v1/notebooks/:notebookId/notes`         | Encrypted note page                                                                    |
| POST   | `/api/v1/notebooks/:notebookId/notes`         | UUID, ciphertext, nonce, cryptoVersion; returns encrypted record, 201                  |
| GET    | `/api/v1/notebooks/:notebookId/notes/:noteId` | Encrypted record with ownership, timestamps and revision                               |
| PUT    | `/api/v1/notebooks/:notebookId/notes/:noteId` | Ciphertext, nonce, cryptoVersion and expectedRevision; returns incremented record      |
| DELETE | `/api/v1/notebooks/:notebookId/notes/:noteId` | `expectedRevision` query parameter, 204                                                |

The v1 key envelope is flat in notebook requests and records. It includes `encryptedNotebookKey`, `keyNonce`, `cryptoVersion`, and `kdf` with algorithm, salt, memoryKiB, iterations, parallelism, and keyLength. The backend assigns initial revisions of 1 for creates and rejects unknown body fields. The sessions DTO omits a current-session flag. OAuth callback failures render a backend error response at the callback URL, so an in-app failure screen would require a backend contract change.

JSON responses wrap data as `{ success: true, data, message? }`. Error responses wrap `{ success: false, error: { code, message } }`. The client uses stable codes with local messages. Protected requests include cookies. Writes include `X-CSRF-Token` and the browser sends an allowed Origin. The client consumes 204 without JSON parsing.

List pagination uses opaque URL-safe `cursor` and optionally `limit`. The backend response contains items, nextCursor and hasMore. Searches use the loaded pages. The UI deduplicates IDs because writes can move items within a cursor traversal.

`TOKEN_EXPIRED` and `UNAUTHORIZED` allow one coordinated refresh. `SESSION_REVOKED`, `SESSION_EXPIRED`, `INVALID_REFRESH_TOKEN` and `REFRESH_TOKEN_REUSE` end local access. `CSRF_VALIDATION_FAILED` clears cached CSRF and locks the vault. `REVISION_CONFLICT` requires fetching current data before retrying. `PAYLOAD_TOO_LARGE`, `RATE_LIMIT_EXCEEDED`, resource-not-found codes, validation errors and server failures receive safe messages. A failed or ambiguous rotation ends local access to prevent repeated use of an already-consumed refresh token.
