# SafeVault architecture

The application is a Go modular monolith deployed as one HTTP process with a MongoDB replica set. The browser implements notebook password handling, Argon2id, AES-GCM, and idle locks. Google provides identity. SafeVault manages its own sessions and stores encrypted data and plaintext dashboard metadata.

## Request lifecycle

The TLS ingress forwards requests to Gin. Middleware applies response headers, request IDs, structured logging, recovery, origin restrictions, in-memory rate limits, and deadlines. Protected requests verify the access JWT and check MongoDB for a matching active session. State-changing requests also require an allowed Origin and a session-bound HMAC CSRF token. Route handlers decode specific JSON shapes and validate IDs, pagination, ciphertext structure, and revisions. Repository operations use fixed filters scoped to the authenticated user and notebook. The API maps failures to stable error codes and excludes raw inputs and infrastructure errors from request logs.

## Authentication and token state

The API generates fresh state, nonce, verifier, and browser secret for each Google login. MongoDB stores state and browser-secret hashes with a short TTL and consumes matching transactions atomically. The callback exchanges the code with PKCE and checks the Google ID token signature, issuer, audience, expiration, nonce, subject, and verified email. The callback uses the Google subject for the user upsert and sends the browser to a configured dashboard origin.

| Credential | Scope and lifetime |
| --- | --- |
| Access JWT | HttpOnly host-only cookie at `/api/v1`. HS256 with issuer, audience, subject, session ID, unique token ID, issuance, not-before, and expiration. Maximum five minutes. |
| Refresh token | Independent random 32-byte opaque token in an HttpOnly host-only cookie at `/api/v1/auth`. MongoDB stores SHA-256 hashes. Maximum fifteen minutes per token, renewed on client request. |
| Session | Maximum eight hours from first login, regardless of refresh activity. The session bounds both token expirations. |
| CSRF token | HMAC over a versioned context and session ID with a dedicated key. The origin-restricted API exposes the token to an authenticated frontend even if only the active refresh cookie is available. |

Rotation marks the old token consumed and inserts one successor in a transaction anchored by a session write. The partial unique index constrains active tokens to one per session. A concurrent attempt can retry against the committed state and detect the consumed token. A replay with a valid CSRF token revokes the session and any active successor while retaining the evidence for subsequent replay attempts until the absolute deadline. Explicit logout, logout-all, and session removal revoke access through the same session state. All protected requests recheck it. A request already past authentication can finish while revocation is committing.

## Collections and indexes

Timestamps are BSON Dates. Users have BSON ObjectIDs. Notebook, note, session, and family IDs use canonical lowercase UUID strings. MongoDB provides a unique primary index on each `_id`.

| Collection | Fields and relationships | Additional indexes |
| --- | --- | --- |
| `users` | Google subject, email, name, picture, creation/update/login dates, internal notebook write counter | Unique `googleSub` |
| `notebooks` | Owner ID, dashboard metadata, encrypted key envelope and KDF parameters, independent metadata and key revisions, creation/update dates, internal note write counter | `userId`; `userId, updatedAt DESC, _id DESC` |
| `notes` | Owner and notebook IDs, ciphertext, nonce, crypto version, revision, creation/update dates | `userId, notebookId`; `userId, notebookId, updatedAt DESC, _id DESC` |
| `sessions` | Owner ID, family ID, user agent, creation/last-refreshed/expiration/revocation dates, current refresh deadline, internal rotation counter | `userId`; unique `familyId`; expiration TTL |
| `refresh_tokens` | Session and family IDs, hash, status, creation/validity/consumption/cleanup dates | Unique `tokenHash`; `familyId`; `sessionId`; partial unique active `sessionId`; cleanup TTL |
| `oauth_transactions` | State hash as primary key, browser hash, nonce, PKCE verifier, expiration | Expiration TTL |

The server checks expiration itself because TTL deletion runs asynchronously. Notebook creation takes a user-document write before counting the user’s notebooks. Note creation takes an owned parent-document write before counting notes and inserting. Deleting a notebook removes the parent and owned notes in one transaction, so creation and deletion contend on the same parent. Compare-and-set updates distinguish a missing owned row from an outdated revision. Dashboard metadata changes increment `revision`. Rewrapping a notebook key increments `keyRevision`. Note updates change their own `revision`. Pagination uses timestamps and UUIDs in descending order. Session pagination uses immutable creation time, while vault pagination uses last update time.
