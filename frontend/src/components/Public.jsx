import {
  ArrowDownRight,
  ArrowRight,
  BookOpen,
  Braces,
  Check,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  Moon,
  ShieldCheck,
  Sun,
  Terminal,
} from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { Button } from './ui'
import { appName, usePreferences } from '../features/preferences'
export function Brand() {
  return (
    <Link to="/" className="brand" aria-label={appName + ' home'}>
      <span className="brand-mark">
        <ShieldCheck size={19} />
      </span>
      {appName}
      <span className="brand-dot">.</span>
    </Link>
  )
}
export function ThemeButton() {
  const { theme, setTheme } = usePreferences()
  return (
    <Button
      variant="ghost"
      className="icon-button"
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
    >
      {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
    </Button>
  )
}
const protections = [
  {
    icon: LockKeyhole,
    title: 'Encrypted on your device',
    body: 'Every title, tag, and note is encrypted locally with AES-256-GCM.',
  },
  {
    icon: KeyRound,
    title: 'A key for every notebook',
    body: 'Each notebook has an independent key protected by its own password.',
  },
  {
    icon: Fingerprint,
    title: 'Identity, kept separate',
    body: 'Google signs you in. Your notebook password unlocks what’s inside.',
  },
]
export function Public({ loginUrl }) {
  const { pathname } = useLocation()
  return (
    <div className="public">
      <header className="public-nav">
        <div className="public-wrap nav-inner">
          <Brand />
          <nav aria-label="Public navigation">
            <Link to="/security">Security</Link>
            <Link to="/privacy">Privacy</Link>
          </nav>
          <div className="nav-actions">
            <ThemeButton />
            <Button variant="outline" asChild>
              <Link to="/login">
                Sign in <ArrowRight size={15} />
              </Link>
            </Button>
          </div>
        </div>
      </header>
      {pathname === '/' ? (
        <main className="public-wrap">
          <section className="hero">
            <div className="hero-copy">
              <div className="eyebrow">
                <span /> CLIENT-SIDE ENCRYPTED WORKSPACE
              </div>
              <h1>
                Your secrets.
                <br />
                Your keys.
                <br />
                <em>Your vault.</em>
              </h1>
              <p>
                A private workspace for passwords, API keys, environment files, and the things you
                keep confidential.
              </p>
              <div className="hero-actions">
                <Button asChild>
                  <Link to="/login">
                    Get started <ArrowRight size={17} />
                  </Link>
                </Button>
                <Button variant="outline" asChild>
                  <Link to="/security">
                    How it works <ArrowDownRight size={16} />
                  </Link>
                </Button>
              </div>
              <div className="hero-proof">
                <ShieldCheck size={16} /> Your notebook passwords stay on your device.
              </div>
            </div>
            <div className="vault-illustration" aria-hidden="true">
              <div className="vault-preview">
                <div className="preview-top">
                  <span className="window-dots">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span>
                    <LockKeyhole size={12} /> safevault / notebooks
                  </span>
                  <span className="preview-online" />
                </div>
                <div className="preview-body">
                  <div className="preview-side">
                    <span className="mini-logo">
                      <ShieldCheck size={16} />
                    </span>
                    <BookOpen size={15} />
                    <KeyRound size={15} />
                    <Terminal size={15} />
                  </div>
                  <div className="preview-main">
                    <div className="preview-title">
                      <div>
                        <small>WORKSPACE</small>
                        <strong>My notebooks</strong>
                      </div>
                      <span>
                        <LockKeyhole size={12} /> Locked
                      </span>
                    </div>
                    <div className="preview-row">
                      <div className="preview-icon cyan">
                        <Braces size={18} />
                      </div>
                      <div>
                        <b>Development</b>
                        <small>API keys & environment files</small>
                      </div>
                      <LockKeyhole size={15} />
                    </div>
                    <div className="preview-row">
                      <div className="preview-icon violet">
                        <KeyRound size={17} />
                      </div>
                      <div>
                        <b>Personal</b>
                        <small>Logins & private notes</small>
                      </div>
                      <LockKeyhole size={15} />
                    </div>
                    <div className="preview-row">
                      <div className="preview-icon amber">
                        <BookOpen size={17} />
                      </div>
                      <div>
                        <b>Work</b>
                        <small>Projects & credentials</small>
                      </div>
                      <LockKeyhole size={15} />
                    </div>
                  </div>
                </div>
                <div className="preview-foot">
                  <span>
                    <Check size={13} /> Local encryption
                  </span>
                  <span>AES-256-GCM</span>
                </div>
              </div>
            </div>
          </section>
          <section className="protections" aria-label="SafeVault protections">
            {protections.map(({ icon: Icon, title, body }) => (
              <article key={title}>
                <span className="feature-icon">
                  <Icon size={19} />
                </span>
                <h2>{title}</h2>
                <p>{body}</p>
              </article>
            ))}
          </section>
        </main>
      ) : (
        <main className="public-wrap center-page">
          {pathname === '/login' ? (
            <div className="panel auth-card">
              <span className="feature-icon">
                <ShieldCheck size={25} />
              </span>
              <h1>Sign in to SafeVault</h1>
              <p>Use your Google account to open your workspace.</p>
              {loginUrl ? (
                <Button asChild>
                  <a href={loginUrl}>
                    Continue with Google <ArrowRight size={17} />
                  </a>
                </Button>
              ) : (
                <p role="alert">The API endpoint needs to be configured.</p>
              )}
              <p className="muted">
                Your separate notebook password protects the contents of each notebook.
              </p>
            </div>
          ) : pathname === '/security' || pathname === '/privacy' ? (
            <article className="panel prose">
              <h1>{pathname === '/security' ? 'Security' : 'Privacy'}</h1>
              <p>
                SafeVault encrypts note titles, types, tags, and contents in your browser. Each
                notebook uses its own AES-256-GCM key and an Argon2id-derived wrapping key.
              </p>
              <p>
                The service can see account information, notebook names, descriptions, icons,
                colors, timestamps, and encrypted payload sizes.
              </p>
              <p>
                Google handles sign-in. Keep your notebook passwords somewhere safe. A lost notebook
                password cannot be recovered.
              </p>
              <p>
                An unlocked device, malicious browser extension, or compromised frontend can expose
                secrets. SafeVault requires independent security review before use with real
                financial or production credentials.
              </p>
            </article>
          ) : (
            <div>
              <h1>Page not found</h1>
              <Button asChild>
                <Link to="/">Return home</Link>
              </Button>
            </div>
          )}
        </main>
      )}
      <footer className="public-wrap public-footer">
        <Brand />
        <span>Private notebooks for sensitive information.</span>
        <Link to="/security">
          Security <ArrowRight size={14} />
        </Link>
      </footer>
    </div>
  )
}
