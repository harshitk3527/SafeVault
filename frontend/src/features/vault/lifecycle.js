import { create } from 'zustand'
import { cryptoWorker } from '../../crypto/worker-client'
export const IDLE_MS = 5 * 60 * 1000
export const useVault = create(() => ({
  remaining: IDLE_MS,
}))
let current
let timer
export function lockVault() {
  if (typeof document !== 'undefined')
    document.documentElement.setAttribute('data-vault-locked', '')
  if (timer) clearTimeout(timer)
  const scope = current
  current = undefined
  scope?.abort()
  useVault.setState({ unlocked: undefined, remaining: IDLE_MS })
}
export function checkIdle() {
  if (!current?.deadline) return
  const remaining = current.deadline - Date.now()
  if (remaining <= 0) lockVault()
  else useVault.setState({ remaining })
}
function tick() {
  checkIdle()
  if (current?.deadline) timer = setTimeout(tick, 1000)
}
export function activity() {
  checkIdle()
  if (current?.deadline) current.deadline = Date.now() + IDLE_MS
}
function beginSession(id) {
  const worker = cryptoWorker()
  const aborter = new AbortController()
  return {
    id,
    worker,
    signal: aborter.signal,
    deadline: 0,
    assertActive() {
      checkIdle()
      aborter.signal.throwIfAborted()
    },
    abort() {
      aborter.abort()
      worker.close()
    },
  }
}
export function prepareVault(id) {
  lockVault()
  const scope = beginSession(id)
  current = scope
  scope.deadline = Date.now() + IDLE_MS
  tick()
  return scope
}
export function markUnlocked(scope) {
  scope.assertActive()
  scope.deadline = Date.now() + IDLE_MS
  if (typeof document !== 'undefined') document.documentElement.removeAttribute('data-vault-locked')
  useVault.setState({ unlocked: scope.id, remaining: IDLE_MS })
}
export function activeVault(id) {
  checkIdle()
  if (!current || useVault.getState().unlocked !== id) return undefined
  current.assertActive()
  return current
}
