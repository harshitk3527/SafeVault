import Workspace from '../notes/Workspace'
import { useLayoutEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, LockKeyhole, Settings2 } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Button, Dialog } from '../../components/ui'
import { ErrorMessage, Secret, cryptoMessage } from '../../components/Form'
import { ApiError, errorText } from '../../lib/api/client'
import { uuid } from '../../lib/api/schemas'
import { vaultApi } from '../../lib/api/vault'
import { useAuth } from '../auth/session'
import { activeVault, lockVault, markUnlocked, prepareVault, useVault } from '../vault/lifecycle'
import NotebookForm from './NotebookForm'
import { NotebookIcon, notebookKey, notebookListKey } from './Dashboard'
export default function NotebookPage() {
  const { notebookId } = useParams()
  if (!uuid.safeParse(notebookId).success)
    return (
      <div className="panel">
        <h1>Notebook not found</h1>
        <Link to="/dashboard">Back to notebooks</Link>
      </div>
    )
  return <NotebookScreen key={notebookId} id={notebookId} />
}
function NotebookScreen({ id }) {
  const user = useAuth((state) => state.user)
  const unlocked = useVault((state) => state.unlocked === id)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [settings, setSettings] = useState()
  const [feedback, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const password = useRef(null)
  const mounted = useRef(false)
  const destructive = useRef(undefined)
  const query = useQuery({
    queryKey: notebookKey(user.id, id),
    queryFn: ({ signal }) => vaultApi.get(user.id, id, signal),
  })
  useLayoutEffect(() => {
    mounted.current = true
    const unsubscribe = useVault.subscribe((next, previous) => {
      if (previous.unlocked === id && next.unlocked !== id) setSettings(undefined)
    })
    return () => {
      unsubscribe()
      mounted.current = false
      destructive.current?.abort()
      lockVault()
    }
  }, [id])
  async function unlock(event) {
    event.preventDefault()
    if (busy || !password.current) return
    setBusy(true)
    setError('')
    const value = password.current.value
    password.current.value = ''
    let scope
    try {
      scope = prepareVault(id)
      const latest = await vaultApi.get(user.id, id, scope.signal)
      scope.assertActive()
      await scope.worker.run('unlock', {
        context: { user: user.id, notebook: id },
        password: value,
        envelope: latest,
        revision: latest.keyRevision,
      })
      scope.assertActive()
      queryClient.setQueryData(notebookKey(user.id, id), latest)
      markUnlocked(scope)
    } catch (error) {
      if (mounted.current && (!scope || !scope.signal.aborted)) {
        lockVault()
        setError(error instanceof ApiError ? errorText(error) : cryptoMessage(error))
      }
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  async function remove() {
    setError('')
    setBusy(true)
    const operation = new AbortController()
    destructive.current = operation
    try {
      await vaultApi.remove(id, operation.signal)
      if (!mounted.current || operation.signal.aborted) return
      lockVault()
      const droppedNotebook = { queryKey: notebookKey(user.id, id), refetchType: 'none' }
      const droppedNotes = { queryKey: ['notes', user.id, id], refetchType: 'none' }
      void queryClient.invalidateQueries(droppedNotebook)
      void queryClient.invalidateQueries(droppedNotes)
      void queryClient.invalidateQueries({ queryKey: notebookListKey(user.id) })
      void navigate('/dashboard', { replace: true })
    } catch (error) {
      if (!operation.signal.aborted) setError(errorText(error))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  const row = query.data
  return (
    <div className="page-stack">
      <Link className="back-link" to="/dashboard">
        <ArrowLeft size={15} /> All notebooks
      </Link>
      {query.isPending ? (
        <output className="skeleton">Loading notebook…</output>
      ) : query.isError || !row ? (
        <div className="panel">
          <ErrorMessage>{errorText(query.error)}</ErrorMessage>
          <Button variant="outline" onClick={() => void query.refetch()}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          <div className="page-heading">
            <div className="notebook-heading">
              <NotebookIcon notebook={row} />
              <div>
                <h1>{row.name}</h1>
                {row.description && <p>{row.description}</p>}
              </div>
            </div>
            <Button
              variant="outline"
              onClick={() => {
                setError('')
                setSettings('menu')
              }}
            >
              <Settings2 size={16} /> Notebook settings
            </Button>
          </div>
          {unlocked ? (
            <Workspace user={user.id} notebook={id} />
          ) : (
            <section className="panel unlock-card">
              <span className="feature-icon">
                <LockKeyhole size={23} />
              </span>
              <h2>Unlock notebook</h2>
              <p>Enter the password you chose for this notebook.</p>
              <form
                className="form-stack"
                onSubmit={(event) => void unlock(event)}
                autoComplete="off"
              >
                <Secret label="Notebook password" ref={password} required disabled={busy} />
                <ErrorMessage>{settings !== 'delete' && feedback}</ErrorMessage>
                <Button type="submit" disabled={busy}>
                  {busy ? 'Deriving encryption key…' : 'Unlock notebook'}
                </Button>
              </form>
            </section>
          )}
          {settings === 'menu' && (
            <Dialog
              title="Notebook settings"
              description="Manage notebook details, access, and storage."
              close={() => setSettings(undefined)}
            >
              <div className="form-stack">
                <Button variant="outline" onClick={() => setSettings('metadata')}>
                  Edit details
                </Button>
                {unlocked && (
                  <Button variant="outline" onClick={() => setSettings('password')}>
                    Change notebook password
                  </Button>
                )}
                <Button
                  variant="danger"
                  onClick={() => {
                    setError('')
                    setSettings('delete')
                  }}
                >
                  Delete notebook
                </Button>
              </div>
            </Dialog>
          )}
          {settings === 'metadata' && (
            <NotebookForm
              user={user.id}
              notebook={row}
              close={() => setSettings(undefined)}
              complete={() => {
                setSettings(undefined)
                void query.refetch()
                void queryClient.invalidateQueries({ queryKey: notebookListKey(user.id) })
              }}
            />
          )}
          {settings === 'password' && unlocked && (
            <PasswordDialog
              row={row}
              user={user.id}
              close={() => setSettings(undefined)}
              complete={(next) => {
                queryClient.setQueryData(notebookKey(user.id, id), next)
                void queryClient.invalidateQueries({ queryKey: notebookListKey(user.id) })
                setSettings(undefined)
              }}
            />
          )}
          {settings === 'delete' && (
            <Dialog
              title="Delete notebook?"
              description="This permanently deletes the notebook and all its notes."
              close={() => {
                if (!busy) setSettings(undefined)
              }}
            >
              <ErrorMessage>{feedback}</ErrorMessage>
              <div className="actions">
                <Button variant="danger" disabled={busy} onClick={() => void remove()}>
                  {busy ? 'Deleting…' : 'Delete notebook'}
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => setSettings(undefined)}>
                  Cancel
                </Button>
              </div>
            </Dialog>
          )}
        </>
      )}
    </div>
  )
}
function PasswordDialog({ row, user, close, complete }) {
  const [busy, setBusy] = useState(false)
  const [feedback, setError] = useState('')
  const current = useRef(null)
  const replacement = useRef(null)
  const confirm = useRef(null)
  async function change(event) {
    event.preventDefault()
    const old = current.current
    const next = replacement.current
    const again = confirm.current
    if (!old || !next || !again || busy) return
    if (next.value.length < 12 || next.value !== again.value || next.value === old.value) {
      setError('Use a different password of at least 12 characters, and confirm it.')
      return
    }
    const passwords = { password: old.value, replacement: next.value }
    old.value = next.value = again.value = ''
    const scope = activeVault(row.id)
    if (!scope) return
    setBusy(true)
    setError('')
    try {
      const latest = await vaultApi.get(user, row.id, scope.signal)
      scope.assertActive()
      const envelope = await scope.worker.run('rewrap', {
        ...passwords,
        envelope: latest,
        revision: latest.keyRevision,
      })
      scope.assertActive()
      const updated = await vaultApi.replaceKey(
        user,
        row.id,
        latest.keyRevision,
        envelope,
        scope.signal,
      )
      scope.assertActive()
      complete(updated)
    } catch (error) {
      if (!scope.signal.aborted)
        setError(error instanceof ApiError ? errorText(error) : cryptoMessage(error))
    } finally {
      if (!scope.signal.aborted) setBusy(false)
    }
  }
  return (
    <Dialog
      sensitive
      title="Change notebook password"
      close={() => {
        if (!busy) close()
      }}
      description="Changing the password rewraps the existing notebook key. A previously copied envelope can still be opened with the old password."
    >
      <form className="form-stack" onSubmit={(event) => void change(event)} autoComplete="off">
        <Secret ref={current} label="Current password" required disabled={busy} />
        <Secret
          ref={replacement}
          label="New password"
          required
          disabled={busy}
          autoComplete="new-password"
        />
        <Secret
          ref={confirm}
          label="Confirm new password"
          required
          disabled={busy}
          autoComplete="new-password"
        />
        <ErrorMessage>{feedback}</ErrorMessage>
        <Button type="submit" disabled={busy}>
          {busy ? 'Rewrapping key…' : 'Change password'}
        </Button>
      </form>
    </Dialog>
  )
}
