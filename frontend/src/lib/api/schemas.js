import { z } from 'zod'
export const userId = z.string().regex(/^[0-9a-f]{24}$/)
export const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
export const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const iso = z.iso.datetime({ offset: true })
const timestamps = { createdAt: iso, updatedAt: iso }
export const userSchema = z.object({
  id: userId,
  name: z.string(),
  email: z.email(),
  picture: z.string(),
  ...timestamps,
  lastLoginAt: iso,
})
const printable = (limit) =>
  z
    .string()
    .refine((value) => Array.from(value).length <= limit, 'Use at most ' + limit + ' characters.')
    .refine(
      (value) =>
        Array.from(value).every((char) => char === '\n' || char === '\t' || !/\p{Cc}/u.test(char)),
      'Remove unsupported control characters.',
    )
export const metadataSchema = z.object({
  name: printable(120).refine((value) => value.trim().length > 0, 'Enter a notebook name.'),
  description: printable(500),
  icon: printable(40),
  color: printable(40),
})
const notebookFields = {
  id: uuid,
  userId,
  ...timestamps,
  keyRevision: revision,
  revision,
}
export const kdfSchema = z.object({
  algorithm: z.literal('argon2id'),
  salt: z.string().length(24),
  memoryKiB: z.number().int().min(65536).max(262144),
  iterations: z.number().int().min(2).max(5),
  parallelism: z.number().int().min(1).max(4),
  keyLength: z.literal(32),
})
export const envelopeSchema = z.object({
  encryptedNotebookKey: z.string().length(64),
  keyNonce: z.string().length(16),
  kdf: kdfSchema,
  cryptoVersion: z.literal(1),
})
export const notebookSchema = metadataSchema.safeExtend(notebookFields)
export const notebookDetailSchema = notebookSchema.safeExtend(envelopeSchema.shape)
export const encryptedNoteSchema = z.object({
  id: uuid,
  notebookId: uuid,
  userId,
  ...timestamps,
  revision,
  ciphertext: z.string().max(1398104),
  nonce: z.string().max(32),
  cryptoVersion: z.number().int().nonnegative(),
})
export const sessionSchema = z.object({
  id: uuid,
  createdAt: iso,
  lastUsedAt: iso,
  expiresAt: iso,
  userAgent: z.string(),
})
export const page = (item) =>
  z
    .object({
      items: z.array(item),
      nextCursor: z
        .string()
        .regex(/^[A-Za-z0-9_-]{59}$/)
        .nullable(),
      hasMore: z.boolean(),
    })
    .refine(({ hasMore, nextCursor }) => hasMore === Boolean(nextCursor))
