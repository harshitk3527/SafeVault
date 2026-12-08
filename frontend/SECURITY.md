# Security

SafeVault assumes a trusted browser and device, authentic frontend assets, a trusted TLS deployment, and a properly configured Google OAuth client. The frontend uses Web Crypto for AES-256-GCM and hash-wasm for Argon2id. Each notebook gets an independent random key. Notebook passwords, plaintext notes, and plaintext keys stay in the browser.

Use HTTPS, secure host-only cookies, an exact backend CORS allowlist, a restrictive CSP, and a same-origin or same-site deployment. Review the database and deployment controls alongside the browser application. Browser limitations, the visible notebook metadata, offline password guessing, rollback, and historical envelopes are discussed in the [threat model](docs/THREAT_MODEL.md). The project has not undergone an independent security audit. Complete that review before using it with real financial credentials or production secrets.

Report vulnerabilities privately through GitHub Security Advisories when private reporting is enabled, or reach the repository maintainer through a private contact channel. Include the commit, browser, impact, and reproduction using dummy data. Keep passwords, cookies, and real vault contents out of reports.
