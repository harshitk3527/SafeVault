import { BookOpen, KeyRound, LockKeyhole, LogOut, Menu, Settings, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { Brand, ThemeButton } from '../../components/Public'
import { Button } from '../../components/ui'
import { errorText } from '../../lib/api/client'
import { logout, recheckSession, useAuth } from '../auth/session'
import { activity, checkIdle, lockVault, useVault } from './lifecycle'
import { toast } from 'sonner'
export default function Shell() {
  const user = useAuth((state) => state.user)
  const unlocked = useVault((state) => state.unlocked)
  const { pathname } = useLocation()
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    let lastCheck = Date.now()
    const input = (event) => {
      if (!event.isTrusted) return
      activity()
      if (useVault.getState().unlocked && Date.now() - lastCheck >= 60_000) {
        lastCheck = Date.now()
        recheckSession()
      }
    }
    const visibility = () => {
      document.documentElement.toggleAttribute('data-vault-hidden', document.hidden)
      checkIdle()
    }
    const leave = () => lockVault()
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('focus', checkIdle, true)
    window.addEventListener('pageshow', checkIdle, true)
    window.addEventListener('pagehide', leave)
    for (const event of ['pointerdown', 'keydown', 'wheel', 'touchstart'])
      window.addEventListener(event, input, { capture: true, passive: true })
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('focus', checkIdle, true)
      window.removeEventListener('pageshow', checkIdle, true)
      window.removeEventListener('pagehide', leave)
      for (const event of ['pointerdown', 'keydown', 'wheel', 'touchstart'])
        window.removeEventListener(event, input, true)
      leave()
    }
  }, [])
  const nav = [
    { title: 'Notebooks', to: '/dashboard', icon: BookOpen },
    { title: 'Generator', to: '/generator', icon: KeyRound },
    { title: 'Settings', to: '/settings', icon: Settings },
  ]
  return (
    <div className="app-shell">
      <a className="skip" href="#workspace">
        Skip to workspace
      </a>
      <aside className={'sidebar' + (menu ? ' menu-expanded' : '')}>
        <div className="sidebar-top">
          <Brand />
          <Button
            className="mobile-menu"
            variant="ghost"
            aria-expanded={menu}
            aria-controls="workspace-nav"
            aria-label="Toggle navigation"
            onClick={() => setMenu(!menu)}
          >
            <Menu size={20} />
          </Button>
        </div>
        <nav id="workspace-nav" aria-label="Workspace">
          {nav.map(({ title, to, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              onClick={() => setMenu(false)}
              className={({ isActive }) =>
                isActive || (to === '/dashboard' && pathname.startsWith('/notebooks/'))
                  ? 'side-link active'
                  : 'side-link'
              }
            >
              <Icon size={17} />
              {title}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-end">
          <Link to="/security" className="side-link">
            <ShieldCheck size={16} /> Security
          </Link>
          <div className="side-profile">
            <span className="avatar">
              {(user?.name || user?.email || 'S').slice(0, 1).toUpperCase()}
            </span>
            <span>
              <b>{user?.name || user?.email}</b>
              <small>Google account</small>
            </span>
            <Button
              className="icon-button"
              variant="ghost"
              aria-label="Sign out"
              onClick={() => void logout(false).catch((error) => toast.error(errorText(error)))}
            >
              <LogOut size={17} />
            </Button>
          </div>
        </div>
      </aside>
      <div className="app-body">
        <header className="app-header">
          <span>
            <ShieldCheck size={16} /> SafeVault workspace
          </span>
          <div className="actions">
            {unlocked && (
              <Button variant="outline" onClick={lockVault}>
                <LockKeyhole size={15} /> Lock notebook
              </Button>
            )}
            <ThemeButton />
          </div>
        </header>
        <main className="workspace" id="workspace">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
