import { z } from 'zod'
import { expect, test, vi } from 'vitest'
import { createClient, validateBase } from '../src/lib/api/client'
const user = {
  id: '123456789012345678901234',
  email: 'dummy@example.test',
  name: 'Dummy',
  picture: '',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  lastLoginAt: '2026-01-01T00:00:00Z',
}
const success = (data) => Response.json({ success: true, data })
const expired = () =>
  Response.json({ success: false, error: { code: 'TOKEN_EXPIRED' } }, { status: 401 })
test('concurrent requests in two tabs rotate once and include CSRF', async () => {
  let tail = Promise.resolve()
  const locks = {
    request: (_name, _options, callback) => {
      const result = tail.then(callback)
      tail = result.catch(() => {})
      return result
    },
  }
  let active = false
  const refresh = vi.fn()
  const fetcher = vi.fn(async (url, init) => {
    expect(init?.credentials).toBe('include')
    if (url.endsWith('/csrf')) return success({ csrfToken: 'a'.repeat(43) })
    if (url.endsWith('/refresh')) {
      refresh()
      expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe('a'.repeat(43))
      active = true
      return new Response(null, { status: 204 })
    }
    return active ? success(user) : expired()
  })
  const life = { end: vi.fn(), uncertain: vi.fn() }
  const first = createClient('https://api.example.test/api/v1', life, locks, fetcher)
  const second = createClient('https://api.example.test/api/v1', life, locks, fetcher)
  await expect(Promise.all([first.me(), first.me(), second.me()])).resolves.toEqual([
    user,
    user,
    user,
  ])
  expect(refresh).toHaveBeenCalledOnce()
  expect(life.end).not.toHaveBeenCalled()
})
test('missing cross-tab locks fails closed without rotating cookies', async () => {
  const fetcher = vi.fn(async () => expired())
  const end = vi.fn()
  const client = createClient('/api/v1', { end, uncertain: vi.fn() }, undefined, fetcher)
  await expect(client.me()).rejects.toMatchObject({ code: 'SESSION_EXPIRED' })
  expect(fetcher).toHaveBeenCalledOnce()
  expect(end).toHaveBeenCalledOnce()
})
test('rejects unsafe API URLs', () => {
  for (const value of [
    '//evil.test/api/v1',
    'javascript:alert(1)',
    'https://u:p@api.example/api/v1',
    'http://api.example/api/v1',
  ]) {
    expect(() => validateBase(value, 'https://app.example')).toThrow()
  }
  expect(validateBase('/api/v1', 'https://app.example')).toBe('https://app.example/api/v1')
})
test('an ambiguous refresh is never retried', async () => {
  const calls = []
  const fetcher = vi.fn(async (path) => {
    calls.push(path)
    if (path.endsWith('/csrf')) return success({ csrfToken: 'a'.repeat(43) })
    if (path.endsWith('/refresh')) throw new TypeError('connection closed')
    return expired()
  })
  const end = vi.fn()
  const client = createClient(
    '/api/v1',
    { end, uncertain: vi.fn() },
    {
      request: async (_name, _options, callback) => callback(),
    },
    fetcher,
  )
  await expect(client.me()).rejects.toMatchObject({ code: 'NETWORK' })
  expect(calls.filter((path) => path.endsWith('/refresh'))).toHaveLength(1)
  expect(end).toHaveBeenCalledOnce()
})
test('does not send a write after the browser switches accounts', async () => {
  let meCalls = 0
  const fetcher = vi.fn(async (path) => {
    if (path.endsWith('/me'))
      return success({ ...user, id: meCalls++ === 0 ? user.id : 'abcdef123456789012345678' })
    if (path.endsWith('/csrf')) return success({ csrfToken: 'a'.repeat(43) })
    throw new Error('The mutation must never be sent')
  })
  const end = vi.fn()
  const client = createClient('/api/v1', { end, uncertain: vi.fn() }, undefined, fetcher)
  await client.me()
  await expect(
    client.request('/notebooks', z.undefined(), { method: 'POST', body: {} }),
  ).rejects.toMatchObject({ code: 'SESSION_EXPIRED' })
  expect(fetcher).toHaveBeenCalledTimes(3)
  expect(end).toHaveBeenCalledOnce()
})
test('network failure on a write clears neither the draft scope nor retries the write', async () => {
  const writes = vi.fn()
  const fetcher = vi.fn(async (path) => {
    if (path.endsWith('/me')) return success(user)
    if (path.endsWith('/csrf')) return success({ csrfToken: 'a'.repeat(43) })
    writes()
    throw new TypeError('connection closed')
  })
  const life = { end: vi.fn(), uncertain: vi.fn() }
  const client = createClient('/api/v1', life, undefined, fetcher)
  await client.me()
  await expect(
    client.request('/notebooks', z.undefined(), { method: 'POST', body: {} }),
  ).rejects.toMatchObject({ code: 'NETWORK' })
  expect(writes).toHaveBeenCalledOnce()
  expect(life.end).not.toHaveBeenCalled()
  expect(life.uncertain).not.toHaveBeenCalled()
})
