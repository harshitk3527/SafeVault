import { envelopeSchema, kdfSchema, revision, userId, uuid } from '../lib/api/schemas'
export const MAX_CIPHERTEXT = 1_048_576
export const utf8 = new TextEncoder()
export const utf8Decoder = new TextDecoder('utf-8', { fatal: true })
export const random = (length) => crypto.getRandomValues(new Uint8Array(length))
export function encode(bytes) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  return btoa(binary)
}
export function decode(value, min, max = min) {
  if (
    value.length > Math.ceil(max / 3) * 4 ||
    value.length % 4 !== 0 ||
    /[^A-Za-z0-9+/=]/.test(value)
  ) {
    throw new Error('Invalid Base64')
  }
  const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
  if (bytes.length < min || bytes.length > max || encode(bytes) !== value)
    throw new Error('Invalid Base64')
  return bytes
}
export function passwordBytes(password) {
  if (/[\uD800-\uDFFF]/u.test(password)) throw new Error('The password contains invalid Unicode.')
  return utf8.encode(password)
}
const contextFields = ({ user, notebook }) => [userId.parse(user), uuid.parse(notebook)]
export function notebookAAD(context, next, kdf) {
  return utf8.encode(
    [
      'safevault',
      'notebook-key',
      ...contextFields(context),
      1,
      revision.parse(next),
      kdf.algorithm,
      kdf.salt,
      kdf.memoryKiB,
      kdf.iterations,
      kdf.parallelism,
      kdf.keyLength,
    ].join('\n'),
  )
}
export function noteAAD(context, id, next) {
  return utf8.encode(
    ['safevault', 'note', ...contextFields(context), uuid.parse(id), 1, revision.parse(next)].join(
      '\n',
    ),
  )
}
export async function derive(password, input) {
  const kdf = kdfSchema.parse(input)
  const salt = decode(kdf.salt, 16)
  const bytes = passwordBytes(password)
  try {
    const { argon2id } = await import('hash-wasm')
    return await argon2id({
      password: bytes,
      salt,
      memorySize: kdf.memoryKiB,
      iterations: kdf.iterations,
      parallelism: kdf.parallelism,
      hashLength: kdf.keyLength,
      outputType: 'binary',
    })
  } catch {
    throw new Error('Argon2id is unavailable. Check browser support and available memory.')
  } finally {
    bytes.fill(0)
  }
}
export const importKey = (bytes) =>
  crypto.subtle.importKey('raw', new Uint8Array(bytes), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ])
const algorithm = (iv, additionalData) => ({
  name: 'AES-GCM',
  iv,
  additionalData,
  tagLength: 128,
})
export async function seal(key, plaintext, aad, nonce = random(12)) {
  return new Uint8Array(await crypto.subtle.encrypt(algorithm(nonce, aad), key, plaintext))
}
export async function open(key, ciphertext, aad, nonce) {
  return new Uint8Array(await crypto.subtle.decrypt(algorithm(nonce, aad), key, ciphertext))
}
async function wrappingKey(password, kdf) {
  const derived = await derive(password, kdf)
  try {
    return await importKey(derived)
  } finally {
    derived.fill(0)
  }
}
export async function wrap(context, next, password, notebookKey) {
  const kdf = {
    algorithm: 'argon2id',
    salt: encode(random(16)),
    memoryKiB: 131072,
    iterations: 3,
    parallelism: 1,
    keyLength: 32,
  }
  const aad = notebookAAD(context, next, kdf)
  const nonce = random(12)
  const key = await wrappingKey(password, kdf)
  return {
    encryptedNotebookKey: encode(await seal(key, notebookKey, aad, nonce)),
    keyNonce: encode(nonce),
    kdf,
    cryptoVersion: 1,
  }
}
export async function unwrap(context, current, password, input) {
  const parsed = envelopeSchema.safeParse(input)
  if (!parsed.success) throw new Error('Invalid or unsupported notebook key envelope.')
  const kdf = parsed.data.kdf
  const aad = notebookAAD(context, current, kdf)
  const cipher = decode(parsed.data.encryptedNotebookKey, 48)
  const nonce = decode(parsed.data.keyNonce, 12)
  const key = await wrappingKey(password, kdf)
  try {
    return await open(key, cipher, aad, nonce)
  } catch {
    throw new Error('Incorrect notebook password or corrupted notebook data.')
  }
}
