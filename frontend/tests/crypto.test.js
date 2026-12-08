import { expect, test } from 'vitest'
import {
  decode,
  derive,
  encode,
  importKey,
  noteAAD,
  notebookAAD,
  open,
  passwordBytes,
  random,
  seal,
  unwrap,
  utf8Decoder,
  wrap,
} from '../src/crypto/primitives'
import vector from './crypto-vectors/backend-v1.json'
import { envelopeSchema } from '../src/lib/api/schemas'
const ctx = { user: vector.userId, notebook: vector.notebookId }
const envelope = envelopeSchema.parse(vector.notebookRequest)
test('matches the backend Argon2id, notebook envelope, AAD and note vector', async () => {
  expect(encode(await derive(vector.password, envelope.kdf))).toBe(vector.derivedKey)
  expect(utf8Decoder.decode(notebookAAD(ctx, 1, envelope.kdf))).toBe(vector.notebookAAD)
  const keyBytes = await unwrap(ctx, 1, vector.password, envelope)
  expect(encode(keyBytes)).toBe(vector.notebookKey)
  const key = await importKey(keyBytes)
  expect(key.extractable).toBe(false)
  const aad = noteAAD(ctx, vector.noteId, 1)
  expect(utf8Decoder.decode(aad)).toBe(vector.noteAAD)
  const nonce = decode(vector.noteRequest.nonce, 12)
  const cipher = decode(vector.noteRequest.ciphertext, 17, 1024)
  expect(utf8Decoder.decode(await open(key, cipher, aad, nonce))).toBe(vector.notePlaintext)
  await expect(open(key, cipher, noteAAD(ctx, vector.noteId, 2), nonce)).rejects.toThrow()
  cipher[0] ^= 1
  await expect(open(key, cipher, aad, nonce)).rejects.toThrow()
  await expect(open(await importKey(random(32)), cipher, aad, nonce)).rejects.toThrow()
}, 20000)
test('matches the AES-256-GCM zero-key empty-message tag', async () => {
  const key = await importKey(new Uint8Array(32))
  const tag = await seal(key, new Uint8Array(0), new Uint8Array(0), new Uint8Array(12))
  expect(Buffer.from(tag).toString('hex')).toBe('530f8afbc74536b9a963b4f1c4cb738b')
})
test('rewraps the key with fresh entropy and rejects wrong passwords and revisions', async () => {
  const key = decode(vector.notebookKey, 32)
  const replacement = await wrap(ctx, 2, 'new dummy password for testing', key)
  expect(replacement.kdf.salt).not.toBe(envelope.kdf.salt)
  expect(replacement.keyNonce).not.toBe(envelope.keyNonce)
  await expect(unwrap(ctx, 2, 'new dummy password for testing', replacement)).resolves.toEqual(key)
  await expect(unwrap(ctx, 2, vector.password, replacement)).rejects.toThrow(
    'Incorrect notebook password',
  )
  await expect(unwrap(ctx, 1, 'new dummy password for testing', replacement)).rejects.toThrow()
}, 20000)
test('rejects malformed encodings, invalid Unicode, versions and KDF bounds before deriving', async () => {
  expect(() => decode('AB==', 1)).toThrow()
  expect(() => decode('AA', 1)).toThrow()
  expect(() => passwordBytes(String.fromCharCode(0xd800))).toThrow()
  expect(utf8Decoder.decode(passwordBytes(' café 🔑 '))).toBe(' café 🔑 ')
  await expect(
    unwrap(ctx, 1, vector.password, { ...envelope, cryptoVersion: 99 }),
  ).rejects.toThrow()
  await expect(derive(vector.password, { ...envelope.kdf, memoryKiB: 9999999 })).rejects.toThrow()
})
