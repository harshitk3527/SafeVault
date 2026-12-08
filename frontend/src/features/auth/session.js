import { create } from 'zustand'
import { ApiError, createClient, errorText, validateBase } from '../../lib/api/client'
export const useAuth = create(() => ({ status: 'loading' }))
let cleanupSession = () => {}
let lockVault = () => {}
let initialization
function readConfig() {
  try {
    const configured =
      import.meta.env.VITE_API_BASE_URL ||
      (import.meta.env.DEV ? 'http://localhost:8080/api/v1' : '/api/v1')
    return validateBase(configured, location.origin)
  } catch {
    return undefined
  }
}
const base = readConfig()
export const loginUrl = base ? base + '/auth/google' : undefined
const channel =
  typeof BroadcastChannel === 'function'
    ? new BroadcastChannel('safevault-auth:' + base)
    : undefined
const logoutEvent = 'safevault-signed-out'
function announce() {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel is origin-scoped and accepts one argument.
  channel?.postMessage(logoutEvent)
  try {
    localStorage.setItem(logoutEvent, String(Date.now()))
    localStorage.removeItem(logoutEvent)
  } catch {
    /* storage disabled */
  }
}
export const api = createClient(
  base ?? '',
  {
    end(send) {
      cleanupSession()
      useAuth.setState({ status: 'anonymous', user: undefined, error: undefined })
      if (send) announce()
    },
    uncertain() {
      lockVault()
    },
  },
  typeof navigator !== 'undefined' ? navigator.locks : undefined,
)
function receive() {
  api.reset()
  cleanupSession()
  useAuth.setState({ status: 'anonymous', user: undefined, error: undefined })
}
channel?.addEventListener('message', (event) => {
  if (event.data === logoutEvent) receive()
})
if (typeof window !== 'undefined')
  window.addEventListener('storage', (event) => {
    if (event.key === logoutEvent && event.newValue) receive()
  })
export function setSessionCleanup(cleanup, lock) {
  cleanupSession = cleanup
  lockVault = lock
}
export async function initializeSession() {
  if (!base) {
    useAuth.setState({ status: 'unavailable', error: 'The API endpoint needs to be configured.' })
    return
  }
  if (initialization) return await initialization
  useAuth.setState({ status: 'loading', user: undefined, error: undefined })
  initialization = api
    .me()
    .then((user) => useAuth.setState({ status: 'authenticated', user }))
    .catch((error) => {
      if (useAuth.getState().status !== 'loading') return
      if (error instanceof ApiError && error.status === 401)
        useAuth.setState({ status: 'anonymous' })
      else useAuth.setState({ status: 'unavailable', error: errorText(error) })
    })
    .finally(() => {
      initialization = undefined
    })
  await initialization
}
export async function logout(all) {
  lockVault()
  await api.logout(all)
}
export function recheckSession() {
  if (useAuth.getState().status === 'authenticated') void api.me().catch(() => lockVault())
}
