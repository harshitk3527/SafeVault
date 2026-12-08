# Security

SafeVault uses Google OpenID Connect with PKCE, HS256 access tokens, SHA-256 refresh token hashing, and HMAC-SHA-256 session-bound CSRF. The encrypted payload contract uses AES-256-GCM and Argon2id v0x13 in the client. The backend trusts the configured Google provider for identity and the shipped client and user device for notebook confidentiality.

Deploy behind an HTTPS ingress with secure cookies, exact Google redirects and allowed origins, private authenticated MongoDB connectivity, database-scoped credentials, and independent random JWT and CSRF secrets. Operate the application with restricted secret access and reviewed frontend assets. Avoid logging raw URLs at the ingress, since the callback receives OAuth credentials in its query string. Review [known limitations and threats](docs/THREAT_MODEL.md).

Use GitHub private vulnerability reporting for this repository if enabled. Otherwise contact the repository owner directly through a private channel. Include affected versions or commits, the behavior observed, and steps using dummy data. Keep credentials and personal data out of reports. Coordinate disclosure with the maintainer.

The repository implements the listed controls and their tests. An independent review of cryptographic interoperability, frontend behavior, account recovery and deployment is required before storing real financial credentials or representing the application as audited.
