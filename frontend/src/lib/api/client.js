import { z } from 'zod'
import { userSchema } from './schemas'
export class ApiError extends Error {
  status
  code
  retryAfter
  constructor(status, code, retryAfter) {
    super(code)
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}
const messages = {
  UNSUPPORTED_CRYPTO_VERSION: 'This data uses an unsupported encryption version. Update SafeVault.',
  RESOURCE_ALREADY_EXISTS: 'This item may already have been saved. Refresh the list to check.',
  NETWORK: 'Cannot reach SafeVault. Check your connection and try again.',
  INVALID_RESPONSE: 'SafeVault received an unsupported server response.',
  SESSION_EXPIRED: 'Your session expired. Sign in again.',
  SESSION_REVOKED: 'Your session was revoked. Sign in again.',
  CSRF_VALIDATION_FAILED:
    'The server rejected the request origin or session. Reload and try again.',
  REVISION_CONFLICT: 'This item changed elsewhere. Load the latest revision before retrying.',
  NOTEBOOK_NOT_FOUND: 'This notebook is no longer available.',
  NOTE_NOT_FOUND: 'This note is no longer available.',
  PAYLOAD_TOO_LARGE: 'This item exceeds the server size limit.',
  RATE_LIMIT_EXCEEDED: 'Too many requests. Wait before trying again.',
  VALIDATION_ERROR: 'Check the input and your account limits.',
  SERVICE_UNAVAILABLE: 'SafeVault is temporarily unavailable.',
}
export function errorText(error) {
  if (!(error instanceof ApiError)) return 'The operation could not be completed.'
  const message = messages[error.code] ?? 'SafeVault could not complete the request.'
  return error.code === 'RATE_LIMIT_EXCEEDED' && error.retryAfter && /^\d+$/.test(error.retryAfter)
    ? message + ' Try again in ' + error.retryAfter + ' seconds.'
    : message
}
export function validateBase(value, origin) {
  if (value !== '/api/v1' && !/^https?:\/\//.test(value)) throw new Error('Invalid API base')
  const url = new URL(value, origin)
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/api/v1')
    throw new Error('Invalid API base')
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
    throw new Error('HTTPS is required')
  return url.href
}
const csrfSchema = z.object({ csrfToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
const failure = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string().max(80) }),
})
const canRefresh = (error) =>
  error instanceof ApiError &&
  error.status === 401 &&
  ['UNAUTHORIZED', 'TOKEN_EXPIRED'].includes(error.code)
export function createClient(base, life, locks, fetcher = fetch) {
  let csrf
  let refresh
  let subject
  let generation = 0
  async function raw(path, schema, { method = 'GET', body, signal } = {}, token) {
    const timeout = AbortSignal.timeout(20_000)
    const headers = new Headers({ Accept: 'application/json' })
    if (body !== undefined) headers.set('Content-Type', 'application/json')
    if (token) headers.set('X-CSRF-Token', token)
    let response
    let json
    try {
      response = await fetcher(base + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'include',
        redirect: 'error',
        cache: 'no-store',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      if (response.status !== 204) json = await response.json().catch(() => null)
    } catch (error) {
      if (signal?.aborted) throw error
      throw new ApiError(0, 'NETWORK')
    }
    if (!response.ok) {
      const error = failure.safeParse(json)
      throw new ApiError(
        response.status,
        error.success
          ? error.data.error.code
          : response.status === 503
            ? 'SERVICE_UNAVAILABLE'
            : 'INVALID_RESPONSE',
        response.headers.get('Retry-After') ?? undefined,
      )
    }
    const wrapped = z.object({ success: z.literal(true), data: z.unknown() }).safeParse(json)
    if (response.status !== 204 && !wrapped.success)
      throw new ApiError(response.status, 'INVALID_RESPONSE')
    const data = schema.safeParse(wrapped.data?.data)
    if (!data.success) {
      const version = z.object({ cryptoVersion: z.number() }).safeParse(wrapped.data?.data)
      throw new ApiError(
        response.status,
        version.success && version.data.cryptoVersion !== 1
          ? 'UNSUPPORTED_CRYPTO_VERSION'
          : 'INVALID_RESPONSE',
      )
    }
    return data.data
  }
  function reset() {
    csrf = undefined
    subject = undefined
    generation++
  }
  function end(announce = true) {
    reset()
    life.end(announce)
  }
  function checkGeneration(expected) {
    if (expected !== generation) throw new ApiError(401, 'SESSION_EXPIRED')
  }
  async function getCsrf(signal) {
    const expected = generation
    const result = await raw('/auth/csrf', csrfSchema, { signal })
    checkGeneration(expected)
    return result.csrfToken
  }
  function verifySubject(user) {
    if (subject && subject !== user.id) throw new ApiError(401, 'SESSION_EXPIRED')
  }
  function recover() {
    if (refresh) return refresh
    const expected = generation
    refresh = (async () => {
      if (!locks) throw new ApiError(401, 'SESSION_EXPIRED')
      await locks.request(
        'safevault-session:' + base,
        { signal: AbortSignal.timeout(30_000) },
        async () => {
          checkGeneration(expected)
          let user
          try {
            user = await raw('/auth/me', userSchema)
          } catch (error) {
            if (!canRefresh(error)) throw error
            csrf = undefined
            const token = await getCsrf()
            checkGeneration(expected)
            await raw('/auth/refresh', z.undefined(), { method: 'POST' }, token)
            user = await raw('/auth/me', userSchema)
          }
          checkGeneration(expected)
          verifySubject(user)
        },
      )
    })()
      .catch((error) => {
        if (expected === generation) end()
        throw error
      })
      .finally(() => {
        refresh = undefined
      })
    return refresh
  }
  async function request(path, schema, options = {}) {
    const expected = generation
    const send = async () => {
      const writing = options.method !== undefined && options.method !== 'GET'
      let token = writing ? csrf : undefined
      if (writing && !token) {
        token = await getCsrf(options.signal)
        try {
          verifySubject(await raw('/auth/me', userSchema, { signal: options.signal }))
          checkGeneration(expected)
          csrf = token
        } catch (error) {
          csrf = undefined
          throw error
        }
      }
      checkGeneration(expected)
      options.signal?.throwIfAborted()
      return raw(path, schema, options, token)
    }
    try {
      let value
      try {
        value = await send()
      } catch (error) {
        if (!canRefresh(error)) throw error
        await recover()
        value = await send()
      }
      checkGeneration(expected)
      return value
    } catch (error) {
      if (expected === generation && error instanceof ApiError) {
        if (error.status === 401) end()
        else if (error.code === 'CSRF_VALIDATION_FAILED') {
          csrf = undefined
          life.uncertain()
        }
      }
      throw error
    }
  }
  return {
    request,
    reset,
    async me(signal) {
      const user = await request('/auth/me', userSchema, { signal })
      if (subject && subject !== user.id) {
        end()
        throw new ApiError(401, 'SESSION_EXPIRED')
      }
      subject = user.id
      return user
    },
    async logout(all) {
      if (all) {
        await request('/auth/logout-all', z.undefined(), { method: 'POST' })
        end()
        return
      }
      try {
        const token = await getCsrf()
        await raw('/auth/logout', z.undefined(), { method: 'POST' }, token)
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error
      }
      end()
    },
  }
}
