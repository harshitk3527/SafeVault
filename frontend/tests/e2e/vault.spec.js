import { expect, test } from '@playwright/test'
import { mockApi } from './backend'
const initialPassword = 'dummy password for browser checks'
const newPassword = 'a different dummy browser password'
const originalTitle = 'Dummy database private'
const updatedTitle = '<svg onload=alert(1)> dummy edited'
const dummyContent = 'dummy unencrypted note content'
async function signIn(page) {
  await page.goto('/login')
  await page.getByRole('link', { name: 'Continue with Google' }).click()
  await expect(page.getByRole('heading', { name: 'My notebooks' })).toBeVisible()
}
async function createNotebook(page) {
  await page.getByRole('button', { name: 'New notebook' }).first().click()
  const create = page.getByRole('dialog', { name: 'Create a notebook' })
  await create.getByLabel('Notebook name').fill('Browser test notebook')
  await create.getByLabel('Notebook password', { exact: true }).fill(initialPassword)
  await create.getByLabel('Confirm password', { exact: true }).fill(initialPassword)
  await create.getByRole('checkbox').check()
  await create.getByRole('button', { name: 'Create notebook' }).click()
  await expect(page.getByRole('heading', { name: 'Unlock notebook' })).toBeVisible()
}
async function unlock(page, password) {
  await page.getByLabel('Notebook password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Unlock notebook', exact: true }).click()
}
test('production CSP allows encrypted CRUD, local search, rewrap, idle lock and cross-tab logout', async ({
  page,
  context,
}) => {
  const mock = await mockApi(context)
  await page.clock.install()
  const browserErrors = []
  page.on('pageerror', (error) => browserErrors.push(error.message))
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) browserErrors.push(message.text())
  })
  const response = await page.goto('/')
  expect(response?.headers()['content-security-policy']).toContain(
    "script-src 'self' 'wasm-unsafe-eval'",
  )
  await page.getByRole('link', { name: 'Get started' }).click()
  await page.getByRole('link', { name: 'Continue with Google' }).click()
  await expect(page.getByRole('heading', { name: 'My notebooks' })).toBeVisible()
  await createNotebook(page)
  await unlock(page, 'wrong dummy password')
  await expect(page.getByRole('alert')).toHaveText(
    'Incorrect notebook password or corrupted notebook data.',
  )
  await unlock(page, initialPassword)
  await page.getByRole('button', { name: 'New note' }).click()
  const title = page.getByLabel('Title', { exact: true })
  const content = page.getByRole('textbox', { name: 'Content', exact: true })
  const save = page.getByRole('button', { name: 'Save note' })
  await title.fill(originalTitle)
  await content.fill(dummyContent)
  await save.click()
  await page.getByRole('button', { name: new RegExp(originalTitle) }).click()
  await expect(content).toHaveValue(dummyContent)
  mock.conflictOnNextEdit()
  await title.fill(updatedTitle)
  await save.click()
  await expect(page.getByRole('alert')).toContainText('This item changed elsewhere')
  await expect(title).toHaveValue(updatedTitle)
  await page.getByRole('button', { name: 'Discard draft and load latest' }).click()
  await expect(title).toHaveValue(originalTitle)
  await title.fill(updatedTitle)
  await save.click()
  await page.getByRole('textbox', { name: 'Search notes' }).fill('dummy edited')
  await expect(page.getByText(updatedTitle, { exact: true })).toBeVisible()
  await expect(page.locator('svg[onload]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Notebook settings' }).click()
  await page.getByRole('button', { name: 'Change notebook password' }).click()
  await page.getByLabel('Current password', { exact: true }).fill(initialPassword)
  await page.getByLabel('New password', { exact: true }).fill(newPassword)
  await page.getByLabel('Confirm new password', { exact: true }).fill(newPassword)
  await page.getByRole('button', { name: 'Change password', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Lock notebook', exact: true }).click()
  await expect(page.getByText(updatedTitle, { exact: true })).toHaveCount(0)
  await unlock(page, newPassword)
  await expect(page.getByText(updatedTitle, { exact: true })).toBeVisible()
  await page.clock.fastForward(5 * 60_000 + 1000)
  await expect(page.getByRole('heading', { name: 'Unlock notebook' })).toBeVisible()
  await expect(page.getByText(updatedTitle, { exact: true })).toHaveCount(0)
  await unlock(page, newPassword)
  await expect(page.getByText(updatedTitle, { exact: true })).toBeVisible()
  const other = await context.newPage()
  await other.goto('/dashboard')
  await expect(other.getByRole('heading', { name: 'My notebooks' })).toBeVisible()
  await other.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to SafeVault' })).toBeVisible()
  await expect(page.getByText(updatedTitle, { exact: true })).toHaveCount(0)
  const persisted = await page.evaluate(() =>
    JSON.stringify({
      local: Object.fromEntries(Object.entries(localStorage)),
      session: Object.fromEntries(Object.entries(sessionStorage)),
    }),
  )
  for (const secret of [
    initialPassword,
    newPassword,
    originalTitle,
    dummyContent,
    'dummy edited',
  ]) {
    expect(mock.bodies.join('\n')).not.toContain(secret)
    expect(persisted).not.toContain(secret)
  }
  expect(
    mock.writes
      .filter(({ path }) => path.includes('/notes'))
      .map(({ body }) => Object.keys(body).toSorted()),
  ).toEqual([
    ['ciphertext', 'cryptoVersion', 'id', 'nonce'],
    ['ciphertext', 'cryptoVersion', 'expectedRevision', 'nonce'],
  ])
  expect(browserErrors).toEqual([])
})
test('imports and exports .env files locally and deletes notes and notebooks with confirmation', async ({
  page,
  context,
}) => {
  const { bodies } = await mockApi(context)
  const original = '# dummy settings\r\nTEST_TOKEN=sample-value\r\n'
  await signIn(page)
  await createNotebook(page)
  await unlock(page, initialPassword)
  await page.getByRole('button', { name: 'New note' }).click()
  await page.getByLabel('Note type', { exact: true }).selectOption('env')
  await page.getByLabel('Title', { exact: true }).fill('Dummy environment')
  await page
    .getByLabel('Import environment file')
    .setInputFiles({ name: '.env', mimeType: 'text/plain', buffer: Buffer.from(original) })
  await page.getByRole('button', { name: 'Show environment content' }).click()
  await expect(page.getByLabel('Environment content', { exact: true })).toHaveValue(
    original.replaceAll('\r\n', '\n'),
  )
  await page.getByRole('button', { name: 'Export file' }).click()
  const downloadReady = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download plaintext' }).click()
  const download = await downloadReady
  expect(download.suggestedFilename()).toBe('Dummy-environment.env')
  const stream = await download.createReadStream()
  const chunks = []
  for await (const chunk of stream) if (Buffer.isBuffer(chunk)) chunks.push(chunk)
  expect(Buffer.concat(chunks).toString()).toBe(original)
  await page.getByRole('button', { name: 'Save note' }).click()
  const envNote = page.getByRole('button', { name: /Dummy environment Environment file/ })
  await envNote.click()
  await page.getByRole('button', { name: 'Delete note' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete note' }).click()
  await expect(envNote).toHaveCount(0)
  expect(bodies.join('\n')).not.toContain('sample-value')
  await page.getByRole('button', { name: 'Notebook settings' }).click()
  await page.getByRole('button', { name: 'Edit details' }).click()
  await page.getByLabel('Notebook name').fill('Renamed dummy notebook')
  await page.getByRole('button', { name: 'Save details' }).click()
  await expect(page.getByRole('heading', { name: 'Renamed dummy notebook' })).toBeVisible()
  await page.getByRole('button', { name: 'Notebook settings' }).click()
  await page.getByRole('button', { name: 'Delete notebook' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete notebook' }).click()
  await expect(page.getByRole('heading', { name: 'My notebooks' })).toBeVisible()
})
test('protected routes redirect, mobile fits, and session revocation and logout-all work', async ({
  page,
  context,
}) => {
  await mockApi(context)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings/sessions')
  await expect(page.getByRole('heading', { name: 'Sign in to SafeVault' })).toBeVisible()
  await page.getByRole('link', { name: 'SafeVault home' }).first().click()
  await expect(
    page.getByRole('heading', { name: 'Your secrets. Your keys. Your vault.' }),
  ).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await signIn(page)
  await page.goto('/settings/sessions')
  const other = page.getByRole('article').filter({ hasText: 'Dummy other browser' })
  await other.getByRole('button', { name: 'Revoke' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke session' }).click()
  await expect(other).toHaveCount(0)
  await page.getByRole('link', { name: 'Account settings' }).click()
  await page.getByRole('button', { name: 'Sign out all devices' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out all devices' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to SafeVault' })).toBeVisible()
})
