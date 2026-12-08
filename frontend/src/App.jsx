import { lazy, Suspense, useEffect } from 'react'
import { Route, Routes } from 'react-router-dom'
import { Public } from './components/Public'
import { appName, usePreferences } from './features/preferences'
import { loginUrl } from './features/auth/session'
import Protected from './features/auth/Protected'
import Shell from './features/vault/Shell'
const Settings = lazy(() => import('./features/settings/Settings'))
const Sessions = lazy(() => import('./features/settings/Sessions'))
const Generator = lazy(() => import('./features/generator/Generator'))
const Dashboard = lazy(() => import('./features/notebooks/Dashboard'))
const NotebookPage = lazy(() => import('./features/notebooks/NotebookPage'))
export default function App() {
  useEffect(() => {
    document.title = appName
  }, [])
  const theme = usePreferences((state) => state.theme)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  return (
    <Suspense
      fallback={
        <main className="center-page">
          <output>Loading workspace…</output>
        </main>
      }
    >
      <Routes>
        <Route element={<Protected />}>
          <Route element={<Shell />}>
            <Route path="/settings" element={<Settings />} />
            <Route path="/settings/sessions" element={<Sessions />} />
            <Route path="/generator" element={<Generator />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/notebooks/:notebookId" element={<NotebookPage />} />
          </Route>
        </Route>
        <Route path="*" element={<Public loginUrl={loginUrl} />} />
      </Routes>
    </Suspense>
  )
}
