import { expect, test } from 'vitest'
import { generatePassphrase, generatePassword } from '../src/features/generator/random'
import { preserveLineEndings, readEnvFile } from '../src/features/notes/env-file'
import { parsePlaintext, permittedUrl, plaintextSchema } from '../src/features/notes/model'
test('preserves environment comments, BOM, and CRLF, and rejects oversized files', async () => {
  const original = '\uFEFF# keep\r\nKEY="dummy"\r\n'
  await expect(readEnvFile(new File([original], '.env'))).resolves.toBe(original)
  expect(preserveLineEndings(original, '\uFEFF# keep\nKEY="edited"\n')).toBe(
    original.replace('dummy', 'edited'),
  )
  await expect(readEnvFile(new File([new Uint8Array(524289)], '.env'))).rejects.toThrow('512 KiB')
})
test('validates note discriminants and safe URLs, and supports the backend sample', () => {
  expect(parsePlaintext('{"title":"Fixture","content":"dummy"}').type).toBe('secure')
  expect(permittedUrl('https://example.test')).toBe(true)
  for (const url of [
    'javascript:alert(1)',
    '//example.test',
    'https://u:p@example.test',
    'https://example.test\\evil',
  ]) {
    expect(permittedUrl(url)).toBe(false)
  }
  expect(
    plaintextSchema.safeParse({
      version: 1,
      title: 'test',
      type: 'ssh',
      tags: [],
      fields: { content: 'dummy' },
    }).success,
  ).toBe(false)
})
test('generates a passphrase from the bundled list and satisfies password categories', async () => {
  const password = generatePassword(24, ['uppercase', 'lowercase', 'numbers', 'symbols'], true)
  expect(password).toHaveLength(24)
  expect(password).toMatch(/[A-Z]/)
  expect(password).toMatch(/[a-z]/)
  expect(password).toMatch(/[2-9]/)
  expect(password).toMatch(/[^a-z0-9]/i)
  expect(password).not.toMatch(/[O0Il1]/)
  expect((await generatePassphrase(6)).split(' ')).toHaveLength(6)
})
