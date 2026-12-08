const MAX_FILE = 524288
export async function readEnvFile(file) {
  if (file.size > MAX_FILE) throw new Error('Choose a UTF-8 file no larger than 512 KiB.')
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      await file.arrayBuffer(),
    )
  } catch {
    throw new Error('The file could not be read as UTF-8.')
  }
}
export function preserveLineEndings(previous, changed) {
  const pieces = previous.split(/(\r\n|\r|\n)/)
  const lines = pieces.filter((_, index) => index % 2 === 0)
  const next = changed.split('\n')
  let prefix = 0
  while (prefix < lines.length && prefix < next.length && lines[prefix] === next[prefix]) prefix++
  let suffix = 0
  while (
    suffix < lines.length - prefix &&
    suffix < next.length - prefix &&
    lines[lines.length - suffix - 1] === next[next.length - suffix - 1]
  )
    suffix++
  const preferred = pieces.find((_, index) => index % 2 === 1) ?? '\n'
  return next
    .map((line, index) => {
      if (index === next.length - 1) return line
      const oldIndex =
        index < prefix
          ? index
          : index >= next.length - suffix
            ? index + lines.length - next.length
            : -1
      return line + (pieces[oldIndex * 2 + 1] ?? preferred)
    })
    .join('')
}
export function exportEnvFile(title, content) {
  const name = title
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  const url = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name ? name + '.env' : '.env'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
