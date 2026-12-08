import { useEffect, useRef, useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { FileLock2, Plus, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../components/ui'
import { ErrorMessage, cryptoMessage, dateLabel } from '../../components/Form'
import { ApiError, errorText } from '../../lib/api/client'
import { distinct, vaultApi } from '../../lib/api/vault'
import { activeVault, useVault } from '../vault/lifecycle'
import Editor from './Editor'
import { isNoteKind, noteKinds, parsePlaintext, templates } from './model'
export default function Workspace({ user, notebook }) {
  const remaining = useVault((state) => (state.remaining <= 30_000 ? state.remaining : 0))
  const [local, setLocal] = useState({
    rows: [],
    corrupt: 0,
    updated: 0,
  })
  const [selected, select] = useState()
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState('')
  const [tag, setTag] = useState('')
  const [order, setOrder] = useState('recent')
  const [busy, setBusy] = useState(false)
  const [feedback, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const instance = useRef(0)
  const query = useInfiniteQuery({
    queryKey: ['notes', user, notebook],
    initialPageParam: undefined,
    queryFn: ({ pageParam, signal }) => vaultApi.listNotes(user, notebook, pageParam, signal),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
  const { data, dataUpdatedAt } = query
  useEffect(() => {
    let cancelled = false
    const scope = activeVault(notebook)
    async function decryptRows() {
      if (!scope || !data) return
      const rows = []
      let corrupt = 0
      for (const encrypted of distinct(data.pages)) {
        if (cancelled || scope.signal.aborted) return
        try {
          const json = await scope.worker.run('decrypt', {
            id: encrypted.id,
            revision: encrypted.revision,
            payload: encrypted,
          })
          scope.assertActive()
          rows.push({ encrypted, plain: parsePlaintext(json) })
        } catch {
          corrupt++
        }
      }
      if (!cancelled && !scope.signal.aborted) setLocal({ rows, corrupt, updated: dataUpdatedAt })
    }
    void decryptRows()
    return () => {
      cancelled = true
    }
  }, [data, dataUpdatedAt, notebook])
  function reset() {
    setError('')
    setConflict(false)
    select(undefined)
  }
  function create() {
    reset()
    select({ id: crypto.randomUUID(), instance: ++instance.current })
  }
  async function open(id) {
    const scope = activeVault(notebook)
    if (!scope || busy) return
    setBusy(true)
    setError('')
    try {
      const encrypted = await vaultApi.getNote(user, notebook, id, scope.signal)
      scope.assertActive()
      const json = await scope.worker.run('decrypt', {
        id,
        revision: encrypted.revision,
        payload: encrypted,
      })
      scope.assertActive()
      const plain = parsePlaintext(json)
      select({ id, instance: ++instance.current, existing: { encrypted, plain } })
      setConflict(false)
    } catch (error) {
      if (!scope.signal.aborted)
        setError(
          error instanceof ApiError
            ? errorText(error)
            : 'This note could not be authenticated or read.',
        )
    } finally {
      if (!scope.signal.aborted) setBusy(false)
    }
  }
  async function mutate(action, plain) {
    const scope = activeVault(notebook)
    if (!scope || !selected || busy || conflict) return
    const { id, existing } = selected
    const revision = existing?.encrypted.revision
    setBusy(true)
    setError('')
    try {
      if (action === 'delete' && revision !== undefined) {
        await vaultApi.removeNote(notebook, id, revision, scope.signal)
        scope.assertActive()
        setLocal((state) => ({
          ...state,
          rows: state.rows.filter((row) => row.encrypted.id !== id),
        }))
        toast.success('Note deleted')
      } else if (plain) {
        const payload = await scope.worker.run('encrypt', {
          id,
          revision: (revision ?? 0) + 1,
          json: JSON.stringify(plain),
        })
        scope.assertActive()
        const encrypted = await vaultApi.writeNote(
          user,
          notebook,
          id,
          payload,
          revision,
          scope.signal,
        )
        scope.assertActive()
        setLocal((state) => ({
          ...state,
          rows: [{ encrypted, plain }, ...state.rows.filter((row) => row.encrypted.id !== id)],
        }))
        toast.success('Encrypted note saved')
      }
      reset()
      void query.refetch()
    } catch (error) {
      if (!scope.signal.aborted) {
        setError(error instanceof ApiError ? errorText(error) : cryptoMessage(error))
        if (error instanceof ApiError && error.code === 'REVISION_CONFLICT') setConflict(true)
      }
    } finally {
      if (!scope.signal.aborted) setBusy(false)
    }
  }
  const tags = [...new Set(local.rows.flatMap(({ plain }) => plain.tags))].toSorted()
  const term = search.toLowerCase()
  const visible = local.rows.filter(
    ({ plain }) =>
      (!kind || plain.type === kind) &&
      (!tag || plain.tags.includes(tag)) &&
      [plain.title, ...plain.tags, ...Object.values(plain.fields)].some((text) =>
        text.toLowerCase().includes(term),
      ),
  )
  if (order === 'title') visible.sort((a, b) => a.plain.title.localeCompare(b.plain.title))
  else visible.sort((a, b) => b.encrypted.updatedAt.localeCompare(a.encrypted.updatedAt))
  const decrypting = query.isPending || Boolean(data && local.updated !== dataUpdatedAt)
  return (
    <section
      className={'notes-workspace' + (selected ? ' has-editor' : '')}
      data-sensitive
      aria-label="Unlocked notebook"
    >
      <div className="panel note-list">
        <div className="page-heading">
          <div>
            <h2>Encrypted notes</h2>
            <span className="pill">Unlocked</span>
          </div>
          <Button disabled={Boolean(selected) || busy} onClick={create}>
            <Plus size={16} /> New note
          </Button>
        </div>
        {remaining > 0 && (
          <output className="error">
            Locks in {Math.ceil(remaining / 1000)} seconds. Unsaved changes will be cleared.
          </output>
        )}
        <label className="search">
          <Search size={16} />
          <input
            aria-label="Search notes"
            placeholder="Search unlocked notes"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            autoComplete="off"
          />
        </label>
        <div className="actions note-filters">
          <select
            aria-label="Filter note type"
            value={kind}
            onChange={(event) => setKind(isNoteKind(event.target.value) ? event.target.value : '')}
          >
            <option value="">All types</option>
            {noteKinds.map((value) => (
              <option key={value} value={value}>
                {templates[value].label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter tag"
            value={tag}
            onChange={(event) => setTag(event.target.value)}
          >
            <option value="">All tags</option>
            {tags.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
          <select
            aria-label="Sort notes"
            value={order}
            onChange={(event) => setOrder(event.target.value)}
          >
            <option value="recent">Recent</option>
            <option value="title">Title</option>
          </select>
        </div>
        {decrypting && <output>Loading and decrypting notes…</output>}
        {query.isError && (
          <div>
            <ErrorMessage>{errorText(query.error)}</ErrorMessage>
            <Button variant="outline" onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        )}
        {local.corrupt > 0 && (
          <ErrorMessage>
            {local.corrupt} {local.corrupt === 1 ? 'note could' : 'notes could'} not be
            authenticated or read.
          </ErrorMessage>
        )}
        {!selected && <ErrorMessage>{feedback}</ErrorMessage>}
        {!visible.length && !decrypting && !query.isError && (
          <p>
            {local.rows.length ? 'No notes match your filters.' : 'Add a note to this notebook.'}
          </p>
        )}
        <ul className="note-rows">
          {visible.map(({ encrypted, plain }) => (
            <li key={encrypted.id}>
              <button
                type="button"
                className="note-row"
                aria-current={selected?.id === encrypted.id ? 'true' : undefined}
                disabled={Boolean(selected) || busy}
                onClick={() => void open(encrypted.id)}
              >
                <FileLock2 size={20} />
                <span>
                  <b>{plain.title}</b>
                  <small>
                    {templates[plain.type].label} · {dateLabel(encrypted.updatedAt)}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {query.hasNextPage && (
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.fetchNextPage()}
          >
            Load more notes
          </Button>
        )}
      </div>
      {selected ? (
        <Editor
          key={selected.instance}
          initial={selected.existing?.plain}
          busy={busy}
          error={feedback}
          canDelete={Boolean(selected.existing)}
          conflict={conflict}
          close={reset}
          save={(plain) => void mutate('save', plain)}
          remove={() => void mutate('delete')}
          reload={() => void open(selected.id)}
        />
      ) : (
        <div className="panel note-placeholder empty">
          <FileLock2 size={28} />
          <h2>{local.rows.length ? 'Select a note' : 'Your notes stay here'}</h2>
          <p>Open an encrypted note or create a new one.</p>
        </div>
      )}
    </section>
  )
}
