/* oxlint-disable unicorn/require-post-message-target-origin -- Dedicated workers have a private message channel. */
import {
  decode,
  encode,
  importKey,
  MAX_CIPHERTEXT,
  noteAAD,
  open,
  random,
  seal,
  unwrap,
  utf8,
  utf8Decoder,
  wrap,
} from './primitives'
const worker = self
let active
let sequence = Promise.resolve()
let queued = 0
async function run(job) {
  if (job.op === 'create') {
    const bytes = random(32)
    try {
      return await wrap(job.context, 1, job.password, bytes)
    } finally {
      bytes.fill(0)
    }
  }
  if (job.op === 'unlock') {
    active = undefined
    const bytes = await unwrap(job.context, job.revision, job.password, job.envelope)
    try {
      active = { context: job.context, key: await importKey(bytes) }
    } finally {
      bytes.fill(0)
    }
    return true
  }
  if (!active) throw new Error('Unlock the notebook first.')
  const { context, key } = active
  if (job.op === 'rewrap') {
    const bytes = await unwrap(context, job.revision, job.password, job.envelope)
    try {
      return await wrap(context, job.revision + 1, job.replacement, bytes)
    } finally {
      bytes.fill(0)
    }
  }
  const aad = noteAAD(context, job.id, job.revision)
  if (job.op === 'encrypt') {
    const nonce = random(12)
    const bytes = utf8.encode(job.json)
    try {
      if (bytes.length + 16 > MAX_CIPHERTEXT)
        throw new Error('The note exceeds the encrypted size limit.')
      return {
        nonce: encode(nonce),
        ciphertext: encode(await seal(key, bytes, aad, nonce)),
        cryptoVersion: 1,
      }
    } finally {
      bytes.fill(0)
    }
  }
  if (job.payload.cryptoVersion !== 1) throw new Error('Unsupported note encryption version.')
  try {
    const bytes = await open(
      key,
      decode(job.payload.ciphertext, 17, MAX_CIPHERTEXT),
      aad,
      decode(job.payload.nonce, 12),
    )
    try {
      return utf8Decoder.decode(bytes)
    } finally {
      bytes.fill(0)
    }
  } catch {
    throw new Error('The note could not be authenticated.')
  }
}
worker.addEventListener('message', ({ data }) => {
  if (queued >= 8) {
    worker.postMessage({
      job: data.job,
      error: 'The notebook is processing another operation.',
    })
    return
  }
  queued++
  sequence = sequence
    .then(() => run(data))
    .then((value) => {
      worker.postMessage({ job: data.job, value })
    })
    .catch((error) => {
      const known = error instanceof Error && !(error instanceof DOMException)
      worker.postMessage({
        job: data.job,
        error: known ? error.message : 'Cryptographic processing failed.',
      })
    })
    .finally(() => {
      queued--
    })
})
