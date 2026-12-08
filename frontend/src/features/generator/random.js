export const alphabets = {
  uppercase: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lowercase: 'abcdefghijklmnopqrstuvwxyz',
  numbers: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{}:,.?',
}
export const categories = ['uppercase', 'lowercase', 'numbers', 'symbols']
export function randomIndex(size) {
  if (!Number.isInteger(size) || size < 1 || size > 2 ** 32)
    throw new RangeError('Invalid random range')
  const ceiling = 2 ** 32 - (2 ** 32 % size)
  const sample = new Uint32Array(1)
  do {
    crypto.getRandomValues(sample)
  } while (sample[0] >= ceiling)
  return sample[0] % size
}
export function generatePassword(length, selected, excludeAmbiguous) {
  if (!Number.isInteger(length) || length < 8 || length > 128 || selected.length === 0)
    throw new Error('Choose a length from 8 to 128 and at least one character set.')
  const sets = [...new Set(selected)].map((kind) =>
    excludeAmbiguous ? alphabets[kind].replace(/[O0Il1]/g, '') : alphabets[kind],
  )
  const pool = sets.join('')
  // Rejection over full strings preserves uniformity over all valid passwords.
  for (;;) {
    const chars = Array.from({ length }, () => pool[randomIndex(pool.length)])
    if (sets.every((set) => chars.some((char) => set.includes(char)))) return chars.join('')
  }
}
export async function generatePassphrase(count) {
  if (!Number.isInteger(count) || count < 6 || count > 12) throw new Error('Choose 6 to 12 words.')
  const { default: raw } = await import('./words.txt?raw')
  const words = raw
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/)[1])
  if (
    words.length !== 7776 ||
    new Set(words).size !== 7776 ||
    !words.every((word) => /^[a-z]+(?:-[a-z]+)?$/.test(word))
  )
    throw new Error('The local wordlist is invalid.')
  return Array.from({ length: count }, () => words[randomIndex(words.length)]).join(' ')
}
