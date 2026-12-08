import { z } from 'zod'
export const templates = {
  password: {
    label: 'Password',
    fields: [
      { key: 'username', label: 'Username or email' },
      { key: 'password', label: 'Password', kind: 'secret' },
      { key: 'website', label: 'Website', kind: 'url' },
      { key: 'notes', label: 'Notes', kind: 'area' },
    ],
  },
  env: {
    label: 'Environment file',
    fields: [
      { key: 'project', label: 'Project name' },
      { key: 'environment', label: 'Environment name' },
      { key: 'content', label: 'Environment content', kind: 'env' },
      { key: 'notes', label: 'Notes', kind: 'area' },
    ],
  },
  secure: { label: 'Secure note', fields: [{ key: 'content', label: 'Content', kind: 'area' }] },
  api: {
    label: 'API credential',
    fields: [
      { key: 'service', label: 'Service name' },
      { key: 'key', label: 'API key', kind: 'secret' },
      { key: 'secret', label: 'Secret', kind: 'secret' },
      { key: 'endpoint', label: 'Endpoint', kind: 'url' },
      { key: 'notes', label: 'Notes', kind: 'area' },
    ],
  },
  database: {
    label: 'Database credential',
    fields: [
      { key: 'engine', label: 'Database type' },
      { key: 'host', label: 'Host' },
      { key: 'port', label: 'Port' },
      { key: 'database', label: 'Database name' },
      { key: 'username', label: 'Username' },
      { key: 'password', label: 'Password', kind: 'secret' },
      { key: 'connectionString', label: 'Connection string', kind: 'secret' },
      { key: 'notes', label: 'Notes', kind: 'area' },
    ],
  },
  ssh: {
    label: 'SSH key',
    fields: [
      { key: 'host', label: 'Host' },
      { key: 'username', label: 'Username' },
      { key: 'publicKey', label: 'Public key', kind: 'area' },
      { key: 'privateKey', label: 'Private key', kind: 'env' },
      { key: 'passphrase', label: 'Passphrase', kind: 'secret' },
      { key: 'notes', label: 'Notes', kind: 'area' },
    ],
  },
  recovery: {
    label: 'Recovery codes',
    fields: [
      { key: 'service', label: 'Service name' },
      { key: 'codes', label: 'Recovery codes', kind: 'env' },
      { key: 'notes', label: 'Notes', kind: 'area' },
    ],
  },
}
export function isNoteKind(value) {
  return Object.hasOwn(templates, value)
}
export const noteKinds = Object.keys(templates).filter(isNoteKind)
export function fields(kind) {
  return templates[kind].fields
}
export function permittedUrl(value) {
  if (value === '') return true
  if (!/^https?:\/\//i.test(value) || /[\p{Cc}\s\\]/u.test(value)) return false
  try {
    const url = new URL(value)
    return Boolean(url.hostname) && !url.username && !url.password
  } catch {
    return false
  }
}
const text = z.string().max(524288)
const url = z.string().max(2048).refine(permittedUrl)
const common = {
  version: z.literal(1),
  title: z.string().trim().min(1).max(160),
  tags: z.array(z.string().min(1).max(40)).max(20),
}
const withType = (type, shape) =>
  z.strictObject({
    ...common,
    type: z.literal(type),
    fields: z.strictObject(shape),
  })
export const plaintextSchema = z.discriminatedUnion('type', [
  withType('password', { username: text, password: text, website: url, notes: text }),
  withType('env', { project: text, environment: text, content: text, notes: text }),
  withType('secure', { content: text }),
  withType('api', { service: text, key: text, secret: text, endpoint: url, notes: text }),
  withType('database', {
    engine: text,
    host: text,
    port: text.refine(
      (value) =>
        value === '' || (/^\d{1,5}$/.test(value) && Number(value) > 0 && Number(value) <= 65535),
    ),
    database: text,
    username: text,
    password: text,
    connectionString: text,
    notes: text,
  }),
  withType('ssh', {
    host: text,
    username: text,
    publicKey: text,
    privateKey: text,
    passphrase: text,
    notes: text,
  }),
  withType('recovery', { service: text, codes: text, notes: text }),
])
export function parsePlaintext(json) {
  const raw = JSON.parse(json)
  const parsed = plaintextSchema.safeParse(raw)
  if (parsed.success) return parsed.data
  // The backend v1 interoperability example predates typed note templates.
  const legacy = z.strictObject({ title: common.title, content: text }).parse(raw)
  return {
    version: 1,
    type: 'secure',
    title: legacy.title,
    fields: { content: legacy.content },
    tags: [],
  }
}
