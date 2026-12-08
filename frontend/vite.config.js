import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'
import policy from './vercel.json' with { type: 'json' }
const { headers } = policy
export default defineConfig({
  plugins: [react(), tailwindcss()],
  worker: { format: 'es' },
  build: {
    sourcemap: false,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
            },
          ],
        },
      },
    },
  },
  preview: {
    headers: Object.fromEntries(headers[0].headers.map(({ key, value }) => [key, value])),
  },
  test: {
    include: ['tests/**/*.test.{js,jsx}'],
    coverage: { include: ['src/**/*.{js,jsx}'] },
  },
})
