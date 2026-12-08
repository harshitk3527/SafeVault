import { toast } from 'sonner'
import { usePreferences } from '../preferences'
let sequence = 0
const digest = async (value) => {
  const bytes = new TextEncoder().encode(value)
  try {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  } finally {
    bytes.fill(0)
  }
}
async function clearIfUnchanged(expected, generation) {
  try {
    if (generation !== sequence || !document.hasFocus()) return
    const permission = await navigator.permissions.query({
      name: 'clipboard-read',
    })
    if (permission.state !== 'granted' || generation !== sequence) return
    const actual = await digest(await navigator.clipboard.readText())
    if (generation === sequence && actual.every((byte, index) => byte === expected[index]))
      await navigator.clipboard.writeText('')
    actual.fill(0)
  } catch {
    /* unavailable without permission or focus */
  } finally {
    expected.fill(0)
  }
}
function scheduleClear(expected, generation) {
  setTimeout(() => {
    void clearIfUnchanged(expected, generation)
  }, 30_000)
}
export async function copySecret(value) {
  const generation = ++sequence
  try {
    await navigator.clipboard.writeText(value)
    toast.success('Copied to clipboard')
  } catch {
    toast.error('Clipboard access is unavailable.')
    return
  }
  if (usePreferences.getState().clearClipboard) {
    try {
      scheduleClear(await digest(value), generation)
    } catch {
      /* clearing is optional */
    }
  }
}
