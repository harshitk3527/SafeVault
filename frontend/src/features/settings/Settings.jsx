import { useState } from 'react'
import { ArrowRight, LogOut, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button, Dialog } from '../../components/ui'
import { ErrorMessage, Field } from '../../components/Form'
import { errorText } from '../../lib/api/client'
import { logout, useAuth } from '../auth/session'
import { usePreferences } from '../preferences'
function profilePicture(value) {
  try {
    const url = new URL(value)
    if (
      url.origin === 'https://lh3.googleusercontent.com' &&
      !url.username &&
      !url.password &&
      !url.hash
    )
      return url.href
  } catch {
    /* invalid profile URL */
  }
  return undefined
}
export default function Settings() {
  const user = useAuth((state) => state.user)
  const { theme, setTheme, clearClipboard, setClearClipboard } = usePreferences()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setError] = useState('')
  const picture = profilePicture(user.picture)
  async function end(all) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await logout(all)
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="page-stack settings-page">
      <div className="page-heading">
        <div>
          <h1>Account settings</h1>
          <p>Manage this workspace and your Google-linked session.</p>
        </div>
      </div>
      <section className="panel form-stack">
        <h2>Profile</h2>
        <div className="notebook-heading">
          {picture ? (
            <img className="avatar" src={picture} alt="" referrerPolicy="no-referrer" />
          ) : (
            <span className="avatar" aria-hidden="true">
              {(user.name || user.email).slice(0, 1).toUpperCase()}
            </span>
          )}
          <div>
            <b>{user.name}</b>
            <p>{user.email}</p>
          </div>
        </div>
      </section>
      <section className="panel form-stack">
        <h2>Preferences</h2>
        <Field label="Color theme">
          <select
            value={theme}
            onChange={(event) => setTheme(event.target.value === 'light' ? 'light' : 'dark')}
          >
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </Field>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={clearClipboard}
            onChange={(event) => setClearClipboard(event.target.checked)}
          />{' '}
          Try to clear copied secrets after 30 seconds
        </label>
        <p>
          SafeVault checks that the clipboard still contains the copied value. Clearing requires
          clipboard-read permission and a focused page. Clipboard history may retain copies.
        </p>
      </section>
      <section className="panel form-stack">
        <h2>Security and sessions</h2>
        <p>
          Notebooks lock after five minutes of inactivity and when you leave the notebook. Signing
          out clears the unlocked workspace across tabs.
        </p>
        <div className="actions">
          <Button variant="outline" asChild>
            <Link to="/settings/sessions">
              Manage sessions <ArrowRight size={15} />
            </Link>
          </Button>
          <Button variant="ghost" asChild>
            <Link to="/security">
              <ShieldCheck size={15} /> Security information
            </Link>
          </Button>
        </div>
        {!confirm && <ErrorMessage>{feedback}</ErrorMessage>}
        <div className="actions">
          <Button variant="outline" disabled={busy} onClick={() => void end(false)}>
            <LogOut size={15} /> Sign out
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              setError('')
              setConfirm(true)
            }}
          >
            Sign out all devices
          </Button>
        </div>
      </section>
      {confirm && (
        <Dialog
          title="Sign out all devices?"
          description="This revokes every SafeVault session for your Google account, including this session."
          close={() => {
            if (!busy) setConfirm(false)
          }}
        >
          <ErrorMessage>{feedback}</ErrorMessage>
          <div className="actions">
            <Button variant="danger" disabled={busy} onClick={() => void end(true)}>
              {busy ? 'Signing out…' : 'Sign out all devices'}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>
              Cancel
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
