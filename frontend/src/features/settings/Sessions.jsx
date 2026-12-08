import { useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { ArrowLeft, Monitor } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button, Dialog } from '../../components/ui'
import { ErrorMessage } from '../../components/Form'
import { errorText } from '../../lib/api/client'
import { distinct, vaultApi } from '../../lib/api/vault'
import { recheckSession, useAuth } from '../auth/session'
import { lockVault } from '../vault/lifecycle'
const sessionDate = (text) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(text),
  )
export default function Sessions() {
  const user = useAuth((state) => state.user)
  const [target, setTarget] = useState()
  const [busy, setBusy] = useState(false)
  const [feedback, setError] = useState('')
  const query = useInfiniteQuery({
    queryKey: ['sessions', user.id],
    initialPageParam: undefined,
    queryFn: ({ pageParam, signal }) => vaultApi.sessions(pageParam, signal),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
  async function revoke() {
    if (!target || busy) return
    setBusy(true)
    setError('')
    try {
      await vaultApi.revoke(target)
      lockVault()
      recheckSession()
      setTarget(undefined)
      void query.refetch()
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }
  const sessions = distinct(query.data?.pages)
  return (
    <div className="page-stack settings-page">
      <Link to="/settings" className="back-link">
        <ArrowLeft size={15} /> Account settings
      </Link>
      <div className="page-heading">
        <div>
          <h1>Active sessions</h1>
          <p>Review browsers signed in to SafeVault and revoke access.</p>
        </div>
      </div>
      {query.isPending && <output>Loading sessions…</output>}
      {query.isError && (
        <div className="panel">
          <ErrorMessage>{errorText(query.error)}</ErrorMessage>
          <Button variant="outline" onClick={() => void query.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {!query.isPending && !query.isError && !sessions.length && (
        <div className="panel empty">
          <h2>No active sessions were returned</h2>
        </div>
      )}
      {sessions.map((session) => (
        <article className="panel session-row" key={session.id}>
          <Monitor size={23} />
          <div>
            <h2>{session.userAgent || 'Unknown browser'}</h2>
            <dl>
              <dt>Created</dt>
              <dd>{sessionDate(session.createdAt)}</dd>
              <dt>Last active</dt>
              <dd>{sessionDate(session.lastUsedAt)}</dd>
              <dt>Expires</dt>
              <dd>{sessionDate(session.expiresAt)}</dd>
            </dl>
          </div>
          <Button
            variant="danger"
            onClick={() => {
              setError('')
              setTarget(session.id)
            }}
          >
            Revoke
          </Button>
        </article>
      ))}
      {query.hasNextPage && (
        <Button
          className="self-start"
          variant="outline"
          disabled={query.isFetching}
          onClick={() => void query.fetchNextPage()}
        >
          Load more sessions
        </Button>
      )}
      {target && (
        <Dialog
          title="Revoke session?"
          description="This browser will need to sign in again to access SafeVault."
          close={() => {
            if (!busy) setTarget(undefined)
          }}
        >
          <ErrorMessage>{feedback}</ErrorMessage>
          <div className="actions">
            <Button variant="danger" disabled={busy} onClick={() => void revoke()}>
              {busy ? 'Revoking…' : 'Revoke session'}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setTarget(undefined)}>
              Cancel
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
