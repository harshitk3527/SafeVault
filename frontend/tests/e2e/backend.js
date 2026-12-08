import { expect } from '@playwright/test'
import { z } from 'zod'
const date = '2026-01-01T00:00:00Z'
const user = {
  id: '0123456789abcdef01234567',
  name: 'Dummy User',
  email: 'dummy@example.test',
  picture: '',
  createdAt: date,
  updatedAt: date,
  lastLoginAt: date,
}
const dates = { createdAt: date, updatedAt: date }
const currentSession = '123e4567-e89b-42d3-a456-426614174019'
const secondSession = '123e4567-e89b-42d3-a456-426614174020'
const ok = (route, data) => route.fulfill({ json: { success: true, data } })
const fail = (route, status, code) =>
  route.fulfill({ status, json: { success: false, error: { code } } })
const empty = (route) => route.fulfill({ status: 204 })
const paginated = (items) => ({ items, nextCursor: null, hasMore: false })
export async function mockApi(context) {
  let signedIn = false
  let conflict = false
  let notebook
  const notes = new Map()
  const sessions = new Map([
    [currentSession, 'Dummy current browser'],
    [secondSession, 'Dummy other browser'],
  ])
  const bodies = []
  const writes = []
  await context.route('**/api/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.slice('/api/v1'.length)
    const method = request.method()
    if (path === '/auth/google') {
      signedIn = true
      return route.fulfill({ status: 302, headers: { Location: '/dashboard' } })
    }
    if (!signedIn) return fail(route, 401, 'UNAUTHORIZED')
    if (path === '/auth/me') return ok(route, user)
    if (path === '/auth/csrf') return ok(route, { csrfToken: 'a'.repeat(43) })
    if (method !== 'GET') expect(request.headers()['x-csrf-token']).toBe('a'.repeat(43))
    if (path === '/auth/logout' || path === '/auth/logout-all') {
      signedIn = false
      return empty(route)
    }
    if (path === '/sessions') {
      return ok(
        route,
        paginated(
          [...sessions].map(([id, userAgent]) => ({
            id,
            userAgent,
            createdAt: date,
            lastUsedAt: date,
            expiresAt: date,
          })),
        ),
      )
    }
    if (path.startsWith('/sessions/') && method === 'DELETE') {
      const id = path.split('/').at(-1) ?? ''
      if (id === currentSession) signedIn = false
      sessions.delete(id)
      return empty(route)
    }
    const notebookPath = '/notebooks/' + notebook?.id
    const noteId = path.split('/').at(-1) ?? ''
    if (method === 'DELETE') {
      if (path === notebookPath) {
        notebook = undefined
        notes.clear()
      } else {
        expect(url.searchParams.get('expectedRevision')).toBe(String(notes.get(noteId)?.revision))
        notes.delete(noteId)
      }
      return empty(route)
    }
    if (method !== 'GET') {
      bodies.push(request.postData() ?? '')
      const body = z.record(z.string(), z.unknown()).parse(request.postDataJSON())
      if (conflict && method === 'PUT' && path.includes('/notes/')) {
        conflict = false
        return fail(route, 409, 'REVISION_CONFLICT')
      }
      writes.push({ path, body })
      if (path === '/notebooks') {
        notebook = { ...body, ...dates, revision: 1, keyRevision: 1, userId: user.id }
        return ok(route, notebook)
      }
      if (path === notebookPath && notebook) {
        const { expectedRevision, ...metadata } = body
        expect(expectedRevision).toBe(notebook.revision)
        notebook = { ...notebook, ...metadata, revision: Number(expectedRevision) + 1 }
        return ok(route, notebook)
      }
      if (path === notebookPath + '/key' && notebook) {
        const { expectedKeyRevision, ...envelope } = body
        expect(expectedKeyRevision).toBe(notebook.keyRevision)
        notebook = { ...notebook, ...envelope, keyRevision: Number(expectedKeyRevision) + 1 }
        return ok(route, notebook)
      }
      if (path.endsWith('/notes') || path.includes('/notes/')) {
        const id = typeof body.id === 'string' ? body.id : noteId
        const { expectedRevision, ...payload } = body
        if (expectedRevision !== undefined) expect(expectedRevision).toBe(notes.get(id)?.revision)
        const note = {
          ...payload,
          id,
          ...dates,
          userId: user.id,
          notebookId: notebook?.id,
          revision: Number(expectedRevision ?? 0) + 1,
        }
        notes.set(id, note)
        return ok(route, note)
      }
    }
    if (path === '/notebooks') {
      const metadata = Object.fromEntries(
        Object.entries(notebook ?? {}).filter(
          ([key]) => !['encryptedNotebookKey', 'keyNonce', 'kdf', 'cryptoVersion'].includes(key),
        ),
      )
      return ok(route, paginated(notebook ? [metadata] : []))
    }
    if (path === notebookPath && notebook) return ok(route, notebook)
    if (path === notebookPath + '/notes' && notebook)
      return ok(route, paginated([...notes.values()]))
    if (path.startsWith(notebookPath + '/notes/') && notebook) {
      const record = notes.get(noteId)
      return record ? ok(route, record) : fail(route, 404, 'NOTE_NOT_FOUND')
    }
    if (path.startsWith('/notebooks/')) return fail(route, 404, 'NOTEBOOK_NOT_FOUND')
    throw new Error('Unexpected test API request ' + method + ' ' + path)
  })
  return {
    bodies,
    writes,
    conflictOnNextEdit: () => {
      conflict = true
    },
  }
}
