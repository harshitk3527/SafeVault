# Cryptographic format v1

Matches the Go backend's [cryptographic contract](https://github.com/harshitk1607/SafeVault-backend/blob/main/docs/CRYPTO_SPEC.md). The vendored dummy fixture under `tests/crypto-vectors/backend-v1.json` exercises that wire format.

| Parameter      | Value                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------- |
| Encryption     | AES-256-GCM, 32-byte key, fresh random 12-byte nonce, 16-byte tag                                    |
| Stored bytes   | Ciphertext with the GCM tag appended, canonical padded RFC 4648 Base64                               |
| KDF            | Argon2id v0x13, exact UTF-8 password bytes with no normalization, fresh 16-byte salt, 32-byte output |
| Defaults       | 131072 KiB, 3 iterations, 1 lane                                                                     |
| Valid bounds   | 65536–262144 KiB, 2–5 iterations, 1–4 lanes                                                          |
| Payload limits | 48-byte wrapped notebook key, 17–1048576 byte encrypted note                                         |

Version 1 identifies the Argon2 version. Validate bounds and all encoded lengths before KDF. Passwords with unpaired surrogates are rejected. Use Web Crypto entropy and authenticated decryption before checking the plaintext JSON schema. The active key is imported as non-extractable.

AAD is UTF-8 text with single LF separators and no trailing newline. Use the authenticated 24-character lower-case hex user ID, trusted lower-case UUIDs, and positive base-ten revision numbers without leading zeroes.

- Key envelope fields in order are `safevault`, `notebook-key`, user ID, notebook ID, crypto version, key revision, `argon2id`, canonical padded Base64 salt, memoryKiB, iterations, parallelism and keyLength.
- Note fields in order are `safevault`, `note`, user ID, notebook ID, note ID, crypto version and note revision.

On creation the AAD revision is 1. On edits authenticate the next revision and send the current revision in the compare-and-set request. The notebook key, note, and notebook metadata revisions advance independently. Every encryption attempt uses a fresh nonce. Rewrapping preserves the notebook key and previous copies of the envelope may still unlock it. Treat \(2^{32}\) AES-GCM encryptions per key as an upper bound for random 96-bit nonces, including unsuccessful attempts. Real vault key rotation would require coordinated re-encryption and is outside the backend's current contract.

New plaintext notes contain `version`, `type`, `title`, `tags`, and typed `fields`. The legacy backend fixture format with exactly title and content can also be read as a secure note.
