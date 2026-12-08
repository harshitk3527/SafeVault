# SafeVault frontend

SafeVault is a browser-based encrypted notebook for passwords, API credentials, environment files, private notes, and other confidential records. Google identifies the account. A separate password unlocks each notebook locally.

## Architecture

The frontend is a React single-page application built with Vite and JavaScript. React Router separates public pages from the authenticated vault shell and lazy-loads protected features. TanStack Query manages API-backed account, notebook, and ciphertext data in memory; Zustand persists only non-secret display preferences.

The API client validates response schemas, sends the backend's HttpOnly session cookies, attaches CSRF tokens to writes, and coordinates refresh across tabs. Google sign-in is a top-level browser navigation. The backend owns account identity and authorization; the frontend checks authenticated user and resource IDs before using returned data.

Notebook passwords and plaintext keys stay in the browser. A dedicated Web Worker validates key-envelope parameters, derives wrapping keys with Argon2id, and encrypts or decrypts with AES-256-GCM. Authenticated data binds encrypted records to their user, notebook, note, crypto version, and revision. The worker holds only the active notebook key; inactivity, navigation, page hiding, and session loss lock the vault and clear decrypted workspace state on a best-effort basis. Notes are decrypted locally, so searching and sorting note content happen in the browser.

For the API contract, key lifecycle, and worker boundary, see [Architecture](docs/ARCHITECTURE.md), [API integration](docs/API_INTEGRATION.md), and [Cryptography](docs/CRYPTO_SPEC.md).

## Local development

Install Bun 1.4.5 and Node.js 24 or newer. Bun installs dependencies and invokes scripts. Vite, Vitest, and Playwright can run under the Node runtime supplied by their executable wrappers.

```sh
bun install --frozen-lockfile
cp .env.example .env
bun run dev
```

On PowerShell, use `Copy-Item .env.example .env`. If the shell blocks the Bun PowerShell shim, use `bun.cmd` for the same commands. Open `http://localhost:5173` with the Go API running at `http://localhost:8080`. Use `localhost` on both origins.

| Public build variable | Default                                                        |
| --------------------- | -------------------------------------------------------------- |
| `VITE_APP_NAME`       | SafeVault                                                      |
| `VITE_API_BASE_URL`   | `http://localhost:8080/api/v1` in dev, `/api/v1` in production |

Set the Go backend's `FRONTEND_URL` to `http://localhost:5173`, `PUBLIC_API_URL` to `http://localhost:8080`, and include the frontend origin in `CORS_ALLOWED_ORIGINS`. Register `http://localhost:8080/api/v1/auth/google/callback` with the Google OAuth client and configure `GOOGLE_REDIRECT_URI` to match. Use the development settings documented by the backend for MongoDB replica-set access, Google client credentials, and independent JWT and CSRF keys. All backend secrets belong in backend configuration. [Backend setup](https://github.com/harshitk1607/SafeVault-backend)

## Build and verification

```sh
bun run format
bun run format:check
bun run lint
bun run test
bun run test:coverage
bun run build
bunx --no-install playwright install chromium
bun run test:e2e
bun audit
```

`bun run check` runs format, lint, Vitest, and the production build. On Linux CI, `bun run test:e2e:install` also installs Chromium's system dependencies. Playwright rebuilds and serves the production assets with the Vercel CSP and a simulated API. It uses port 4187 by default. Set `SAFEVAULT_TEST_PORT` to use another available port. Playwright traces, screenshots, and video are disabled because vault content is sensitive.

Oxlint checks JavaScript, React and hooks, suspicious constructs, and accessibility. Its legacy JSX scope rule is disabled for the automatic JSX runtime. Worker and BroadcastChannel calls use narrow rule exceptions for private and same-origin channels. Oxfmt formats source, configuration, and documentation, with exclusions for generated output, the dependency lockfile, and the upstream passphrase wordlist.

## Stack and layout

| Area              | Implementation                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| UI                | React 19.3.1, Vite 8.4.1, JavaScript, Tailwind CSS 4.3.5, shadcn/ui source components using Radix 1.8.2, Lucide 0.548.0, Sonner 2.0.8 |
| State and forms   | React Router 7.18.7, TanStack Query 5.108.5, Zustand 5.1.0, React Hook Form 7.93.0, Zod 4.6.7                                         |
| Crypto            | Web Crypto AES-256-GCM, hash-wasm 4.13.0 Argon2id, dedicated Web Worker                                                               |
| Tests and tooling | Vitest 4.1.12, React Testing Library 16.3.3, Playwright 1.65.2, Oxlint 1.96.0, Oxfmt 0.81.0                                           |

Exact dependency resolutions are recorded in [bun.lock](bun.lock).

```text
src/
  components/      Shared controls and public pages
  crypto/          Wire-compatible primitives and dedicated worker
  features/        Auth, notebooks, notes, vault, generator, account and sessions
  lib/api/         Fetch, schemas, endpoint adapters
  styles/          Workspace styling
tests/
  crypto-vectors/  Backend interoperability fixture
  e2e/             Playwright production-build flows with a simulated API
docs/              Architecture, API, crypto and threat model
.github/workflows/ Bun-based checks
```

| Route                                  | Purpose                                           |
| -------------------------------------- | ------------------------------------------------- |
| `/`, `/login`                          | Landing page and Google sign-in                   |
| `/dashboard`, `/notebooks/:notebookId` | Protected notebook dashboard and workspace        |
| `/generator`                           | Protected password and passphrase generator       |
| `/settings`, `/settings/sessions`      | Protected account settings and session management |
| `/privacy`, `/security`                | Public privacy and security information           |
| `*`                                    | Not-found page                                    |

## Vercel deployment

Use the Vite framework, Node 24 or newer, Bun 1.4.5, frozen lockfile installation, `bun run build`, and `dist`. Vercel detects the package manager version through `package.json` where supported. Confirm the installed Bun version in the build log. This repo contains a Vercel routing and header configuration. Deployment and the live Google flow require your hosting and OAuth configuration. [Vite static deployment](https://vite.dev/guide/static-deploy.html) · [Vercel configuration](https://vercel.com/docs/project-configuration)

The production build uses `VITE_API_BASE_URL=/api/v1` from `.env.production`. In the frontend Vercel project, remove any Production override for `VITE_API_BASE_URL` or set it to `/api/v1`. The rewrite in `vercel.json` forwards `/api/v1/*` to `safe-vault-backend.vercel.app`, including Google OAuth and its callback. The browser uses the public app origin for both the callback and API requests, so the backend's host-only session cookies work with the frontend's `connect-src 'self'` policy. API responses use `Cache-Control: no-store`.

For `safe-vault.harshitkumar.codes`, use these production backend settings and register the same callback URL as an authorized redirect URI in Google Cloud before switching the frontend deployment.

```dotenv
PUBLIC_API_URL=https://safe-vault.harshitkumar.codes
FRONTEND_URL=https://safe-vault.harshitkumar.codes
CORS_ALLOWED_ORIGINS=https://safe-vault.harshitkumar.codes
GOOGLE_REDIRECT_URI=https://safe-vault.harshitkumar.codes/api/v1/auth/google/callback
```

After redeploying both projects, start a fresh sign-in from `/login` so the callback sets cookies on the public app domain. Verify that `/api/v1/auth/me` on that domain returns JSON with status 401 before sign-in and status 200 after sign-in.

For sibling HTTPS origins, set `VITE_API_BASE_URL=https://api.example.com/api/v1` and add that exact trusted API origin to `connect-src` in `vercel.json`. Set the Go backend's public API URL, frontend URL, credentialed CORS allowlist, and Google callback accordingly. Use secure host-only cookies with the backend's Lax policy. Unrelated hosting domains can block credentialed fetches.

## Security and maintenance

Review [architecture](docs/ARCHITECTURE.md), [API integration](docs/API_INTEGRATION.md), [cryptography](docs/CRYPTO_SPEC.md), [threat model](docs/THREAT_MODEL.md), and [SECURITY.md](SECURITY.md). The browser can drop key references and clear buffers on a best-effort basis. Keep real financial credentials and production secrets out of the app until an independent review is complete.

Keep changes in focused Conventional Commits. Run `bun run check` before committing and run Playwright when changing a browser workflow or deployment headers. Review staged changes for accidental credential or plaintext artifacts. GitHub Actions validates the code and does not deploy.

The bundled 7,776-word passphrase list comes from the Electronic Frontier Foundation's large Diceware list by Joseph Bonneau. SafeVault uses the list locally and joins selected words with spaces. [EFF wordlist](https://www.eff.org/files/2016/07/18/eff_large_wordlist.txt) · [EFF background and attribution](https://www.eff.org/deeplinks/2016/07/new-wordlists-random-passphrases)
