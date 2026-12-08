export default async function setup(config) {
  const originalApi = process.env.VITE_API_BASE_URL
  process.env.VITE_API_BASE_URL = '/api/v1'
  try {
    const { build, preview } = await import('vite')
    await build({ mode: 'production' })
    const baseURL = config.projects[0].use.baseURL
    if (!baseURL) throw new Error('Playwright needs a base URL')
    const { hostname, port } = new URL(baseURL)
    const { httpServer } = await preview({
      preview: { host: hostname, port: Number(port), strictPort: true },
    })
    return () =>
      new Promise((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()))
        httpServer.closeAllConnections()
      })
  } finally {
    if (originalApi === undefined) delete process.env.VITE_API_BASE_URL
    else process.env.VITE_API_BASE_URL = originalApi
  }
}
