import { afterEach, expect, test, vi } from 'vitest'
import {
  activity,
  checkIdle,
  IDLE_MS,
  lockVault,
  markUnlocked,
  prepareVault,
  useVault,
} from '../src/features/vault/lifecycle'
vi.mock('../src/crypto/worker-client', () => ({ cryptoWorker: () => ({ close: vi.fn() }) }))
afterEach(() => {
  lockVault()
  vi.useRealTimers()
})
test('switching notebooks closes the first worker and drops late results', () => {
  const left = prepareVault('first')
  markUnlocked(left)
  const right = prepareVault('second')
  expect(left.signal.aborted).toBe(true)
  expect(left.worker.close).toHaveBeenCalledOnce()
  expect(() => markUnlocked(left)).toThrow()
  markUnlocked(right)
  expect(useVault.getState().unlocked).toBe('second')
})
test('wall-clock checks catch sleep without relying on pending timers', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1000)
  const notebook = prepareVault('one')
  markUnlocked(notebook)
  vi.setSystemTime(1000 + IDLE_MS - 10)
  activity()
  vi.setSystemTime(1000 + IDLE_MS + 10)
  checkIdle()
  expect(notebook.signal.aborted).toBe(false)
  vi.setSystemTime(1000 + 2 * IDLE_MS)
  checkIdle()
  expect(notebook.signal.aborted).toBe(true)
  expect(useVault.getState().unlocked).toBeUndefined()
})
