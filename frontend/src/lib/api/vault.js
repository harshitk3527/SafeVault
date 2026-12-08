import { z } from 'zod'
import { api } from '../../features/auth/session'
import { ApiError } from './client'
import {
  encryptedNoteSchema,
  notebookSchema,
  notebookDetailSchema,
  page,
  revision,
  sessionSchema,
  uuid,
} from './schemas'
const notebook = (id) => '/notebooks/' + uuid.parse(id)
const notes = (id) => notebook(id) + '/notes'
const note = (id, noteId) => notes(id) + '/' + uuid.parse(noteId)
const pagination = (cursor) => (cursor ? '?' + new URLSearchParams({ cursor }) : '')
function owned(value, userId, id = value.id) {
  if (value.userId !== userId || value.id !== id) throw new ApiError(200, 'INVALID_RESPONSE')
  return value
}
function ownedNote(value, user, id, noteId = value.id) {
  if (value.notebookId !== id) throw new ApiError(200, 'INVALID_RESPONSE')
  return owned(value, user, noteId)
}
export const vaultApi = {
  async list(user, cursor, signal) {
    const result = await api.request('/notebooks' + pagination(cursor), page(notebookSchema), {
      signal,
    })
    return { ...result, items: result.items.map((row) => owned(row, user)) }
  },
  async get(user, id, signal) {
    return owned(await api.request(notebook(id), notebookDetailSchema, { signal }), user, id)
  },
  async create(user, id, metadata, envelope, signal) {
    return owned(
      await api.request('/notebooks', notebookDetailSchema, {
        method: 'POST',
        body: { id, ...metadata, ...envelope },
        signal,
      }),
      user,
      id,
    )
  },
  async patch(user, id, expectedRevision, metadata, signal) {
    return owned(
      await api.request(notebook(id), notebookSchema, {
        method: 'PATCH',
        body: { ...metadata, expectedRevision },
        signal,
      }),
      user,
      id,
    )
  },
  remove(id, signal) {
    return api.request(notebook(id), z.undefined(), { method: 'DELETE', signal })
  },
  async replaceKey(user, id, expectedKeyRevision, envelope, signal) {
    return owned(
      await api.request(notebook(id) + '/key', notebookDetailSchema, {
        method: 'PUT',
        body: { ...envelope, expectedKeyRevision },
        signal,
      }),
      user,
      id,
    )
  },
  async listNotes(user, id, cursor, signal) {
    const result = await api.request(notes(id) + pagination(cursor), page(encryptedNoteSchema), {
      signal,
    })
    return { ...result, items: result.items.map((row) => ownedNote(row, user, id)) }
  },
  async getNote(user, id, noteId, signal) {
    return ownedNote(
      await api.request(note(id, noteId), encryptedNoteSchema, { signal }),
      user,
      id,
      noteId,
    )
  },
  async writeNote(user, id, noteId, payload, previous, signal) {
    const row =
      previous === undefined
        ? await api.request(notes(id), encryptedNoteSchema, {
            method: 'POST',
            body: { id: noteId, ...payload },
            signal,
          })
        : await api.request(note(id, noteId), encryptedNoteSchema, {
            method: 'PUT',
            body: { expectedRevision: previous, ...payload },
            signal,
          })
    return ownedNote(row, user, id, noteId)
  },
  removeNote(id, noteId, expected, signal) {
    return api.request(
      note(id, noteId) + '?expectedRevision=' + revision.parse(expected),
      z.undefined(),
      { method: 'DELETE', signal },
    )
  },
  sessions(cursor, signal) {
    return api.request('/sessions' + pagination(cursor), page(sessionSchema), { signal })
  },
  revoke(id) {
    return api.request('/sessions/' + uuid.parse(id), z.undefined(), { method: 'DELETE' })
  },
}
export function distinct(pages) {
  const found = new Map()
  for (const { items } of pages ?? [])
    for (const row of items) if (!found.has(row.id)) found.set(row.id, row)
  return [...found.values()]
}
