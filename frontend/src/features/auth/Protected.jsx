import { useEffect } from 'react'
import { Navigate, Outlet } from 'react-router-dom'
import { Button } from '../../components/ui'
import { initializeSession, recheckSession, useAuth } from './session'
export default function Protected() {
  const { status, error } = useAuth()
  useEffect(() => {
    if (useAuth.getState().status === 'loading') void initializeSession()
    const check = () => {
      if (document.visibilityState === 'visible') recheckSession()
    }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
    }
  }, [])
  if (status === 'anonymous') return <Navigate to="/login" replace />
  if (status === 'unavailable')
    return (
      <main className="center-page">
        <section className="panel">
          <h1>Connection unavailable</h1>
          <p role="alert">{error}</p>
          <Button onClick={() => void initializeSession()}>Try again</Button>
        </section>
      </main>
    )
  if (status === 'loading')
    return (
      <main className="center-page">
        <output>Checking your session…</output>
      </main>
    )
  return <Outlet />
}
