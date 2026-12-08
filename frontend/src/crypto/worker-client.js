/* oxlint-disable unicorn/require-post-message-target-origin -- Dedicated workers have a private message channel. */
export function cryptoWorker() {
  if (!globalThis.isSecureContext || !crypto.subtle || typeof Worker === 'undefined') {
    throw new Error('SafeVault needs a secure browser context with Web Crypto and workers.')
  }
  const worker = new Worker(new URL('./vault.worker.js', import.meta.url), { type: 'module' })
  const pending = new Map()
  let next = 0
  let closed = false
  function close() {
    closed = true
    worker.terminate()
    for (const job of pending.values())
      job.reject(new Error('Cryptographic operation was stopped.'))
    pending.clear()
  }
  worker.addEventListener('message', ({ data }) => {
    const job = pending.get(data.job)
    pending.delete(data.job)
    if ('error' in data) job?.reject(new Error(data.error))
    else job?.done(data)
  })
  worker.addEventListener('error', close)
  worker.addEventListener('messageerror', close)
  return {
    close,
    run(op, input) {
      return new Promise((resolve, reject) => {
        if (closed) {
          reject(new Error('The notebook is locked.'))
          return
        }
        const job = ++next
        pending.set(job, {
          done: (reply) => {
            if ('value' in reply) resolve(reply.value)
          },
          reject,
        })
        try {
          worker.postMessage({ job, op, ...input })
        } catch (error) {
          pending.delete(job)
          reject(error)
        }
      })
    },
  }
}
