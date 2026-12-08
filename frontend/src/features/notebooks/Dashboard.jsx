import { useState } from 'react'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookOpen,
  Braces,
  Folder,
  Grid2X2,
  KeyRound,
  List,
  LockKeyhole,
  Plus,
  Search,
} from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { Button } from '../../components/ui'
import { dateLabel, ErrorMessage } from '../../components/Form'
import { useAuth } from '../auth/session'
import { usePreferences } from '../preferences'
import { distinct, vaultApi } from '../../lib/api/vault'
import { errorText } from '../../lib/api/client'
import NotebookForm from './NotebookForm'
export const notebookListKey = (user) => ['notebooks', user]
export const notebookKey = (user, id) => ['notebook', user, id]
export function NotebookIcon({ notebook }) {
  const Icon =
    notebook.icon === 'code'
      ? Braces
      : notebook.icon === 'key'
        ? KeyRound
        : notebook.icon === 'folder'
          ? Folder
          : BookOpen
  const color = ['violet', 'amber', 'blue'].includes(notebook.color) ? notebook.color : 'cyan'
  return (
    <span className={'notebook-icon ' + color}>
      <Icon size={22} />
    </span>
  )
}
export default function Dashboard() {
  const user = useAuth((state) => state.user)
  const { layout, setLayout } = usePreferences()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const [order, setOrder] = useState('recent')
  const notebooks = useInfiniteQuery({
    queryKey: notebookListKey(user.id),
    initialPageParam: undefined,
    queryFn: ({ pageParam, signal }) => vaultApi.list(user.id, pageParam, signal),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
  const rows = distinct(notebooks.data?.pages).filter((row) =>
    (row.name + ' ' + row.description).toLowerCase().includes(search.toLowerCase()),
  )
  if (order === 'name') rows.sort((left, right) => left.name.localeCompare(right.name))
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h1>My notebooks</h1>
          <p>Separate spaces for your credentials, keys, and private notes.</p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus size={17} /> New notebook
        </Button>
      </div>
      <div className="toolbar">
        <label className="search">
          <Search size={17} />
          <input
            aria-label="Search notebooks"
            placeholder="Search notebooks"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className="actions">
          <select
            aria-label="Sort notebooks"
            value={order}
            onChange={(event) => setOrder(event.target.value)}
          >
            <option value="recent">Recently updated</option>
            <option value="name">Name</option>
          </select>
          <Button
            variant={layout === 'grid' ? 'outline' : 'ghost'}
            className="icon-button"
            aria-label="Grid view"
            aria-pressed={layout === 'grid'}
            onClick={() => setLayout('grid')}
          >
            <Grid2X2 size={16} />
          </Button>
          <Button
            variant={layout === 'list' ? 'outline' : 'ghost'}
            className="icon-button"
            aria-label="List view"
            aria-pressed={layout === 'list'}
            onClick={() => setLayout('list')}
          >
            <List size={16} />
          </Button>
        </div>
      </div>
      {notebooks.isPending && (
        <div className="notebook-grid" aria-label="Loading notebooks">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      )}
      {notebooks.isError && (
        <div className="panel">
          <ErrorMessage>{errorText(notebooks.error)}</ErrorMessage>
          <Button variant="outline" onClick={() => void notebooks.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {!notebooks.isPending && !notebooks.isError && !rows.length && (
        <div className="panel empty">
          <BookOpen size={28} />
          <h2>{search ? 'No matching notebooks' : 'Create your first notebook'}</h2>
          <p>
            {search
              ? 'Try another search or load more notebooks.'
              : 'Choose a separate notebook password to protect the notes you add.'}
          </p>
          {!search && (
            <Button onClick={() => setCreating(true)}>
              <Plus size={17} /> New notebook
            </Button>
          )}
        </div>
      )}
      <div className={layout === 'grid' ? 'notebook-grid' : 'notebook-list'}>
        {rows.map((row) => (
          <Link to={'/notebooks/' + row.id} className="panel notebook-card" key={row.id}>
            <div className="notebook-card-top">
              <NotebookIcon notebook={row} />
              <span className="pill">
                <LockKeyhole size={13} /> Locked
              </span>
            </div>
            <div>
              <h2>{row.name}</h2>
              {row.description && <p>{row.description}</p>}
            </div>
            <small>Updated {dateLabel(row.updatedAt)}</small>
          </Link>
        ))}
      </div>
      {notebooks.hasNextPage && (
        <Button
          className="self-start"
          variant="outline"
          disabled={notebooks.isFetching}
          onClick={() => void notebooks.fetchNextPage()}
        >
          Load more notebooks
        </Button>
      )}
      <p className="metadata-note">
        Notebook names, descriptions, icons, and colors are visible to the service.
      </p>
      {creating && (
        <NotebookForm
          user={user.id}
          close={() => setCreating(false)}
          complete={(id) => {
            void queryClient.invalidateQueries({ queryKey: notebookListKey(user.id) })
            setCreating(false)
            void navigate('/notebooks/' + id)
          }}
        />
      )}
    </div>
  )
}
