import { StrictMode, Component } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import App from './App'
import { lockVault } from './features/vault/lifecycle'
import { setSessionCleanup } from './features/auth/session'
import './index.css'
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 20_000, refetchOnWindowFocus: false } },
})
setSessionCleanup(() => {
  lockVault()
  queryClient.clear()
}, lockVault)
class ErrorBoundary extends Component {
  state = { failed: false }
  componentDidCatch() {
    lockVault()
  }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <main className="center-page">
        <h1>SafeVault stopped unexpectedly</h1>
        <button className="button" onClick={() => location.reload()}>
          Reload SafeVault
        </button>
      </main>
    ) : (
      this.props.children
    )
  }
}
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
        <Toaster position="bottom-right" />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
)
