# Threat model

SafeVault separates account access from notebook encryption. Google identifies the user. The backend can read dashboard metadata, encrypted payloads, and session state. Only a trusted client with the notebook password can unwrap the notebook key.

| Threat | Mitigation and residual exposure |
| --- | --- |
| Database dump | AES-GCM protects note contents and keys behind password-derived envelopes. A dump exposes dashboard metadata, account information, timing, sizes, and ciphertext. An attacker can guess weak notebook passwords offline. |
| Backend compromise | Existing ciphertext remains encrypted against passive collection if clients and passwords stay secure. An active server can misuse account and session state, alter availability, serve old ciphertext, and influence clients. |
| Google account compromise | The attacker can access dashboard metadata and retrieve or delete encrypted data as the user. Notebook confidentiality continues to depend on password strength and client security. |
| Password guessing | Argon2id with random salts increases the cost per guess and prevents reuse of precomputed results across salts. Strong unique notebook passwords are essential. Password reset through Google recovers account access only. |
| Refresh or session theft | TLS, host-only HttpOnly cookies, session-bound CSRF, short access and refresh lifetimes, rotation, reuse detection, and revocation limit exposure. A valid stolen access cookie can read resources until it expires or the session is revoked. Malware acting in the browser’s session can perform allowed operations. |
| Malicious frontend deployments, XSS, and device malware | Delivered frontend code and the user device are trusted with plaintext during unlock. Enforce narrow source policies, reviewed releases and dependencies, and device security. Notebook locks limit the time decrypted data remains resident. |
| Ciphertext manipulation | GCM and context-bound AAD detect payload modifications and substitution across IDs, purposes, and expected revisions on the client. Backend validation checks shape and bounds. |
| Rollback and replay | A malicious server can replay an older complete valid state. Client-side durable knowledge of the latest revision or an independent integrity mechanism is required to detect these cases across devices. |
| Unauthorized deletion | Ownership checks, CSRF, and session revocation protect the API. An authenticated attacker or a malicious backend can delete ciphertext. Encrypted backups support recovery, and prior snapshots can retain deleted data under their retention policy. |
| Denial of service | Body, ciphertext and KDF bounds, quotas, deadlines, and per-IP and per-user limits bound routine costs. Larger attacks require controls at ingress. In-memory limits are independent for each replica, and attackers can exhaust the bounded tracking table until windows expire. |

Account identity, notebook names, descriptions, icons, colors, timestamps, record counts, payload sizes, and access patterns remain visible. Changes to the notebook password rewrap the existing key. A historical envelope and its old password can recover that key. Password changes cannot retroactively protect data already copied.
