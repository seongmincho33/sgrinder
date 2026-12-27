import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { tr, tx } from '@/shared/i18n'
import { LanguageMenu } from '@/features/change-language'
import { TUTORIAL_LINK } from '@/features/tutorial'
import { API_MODE } from '@/shared/config'
import { replayIntro } from '@/shared/lib'
import { useTermSettings } from '@/shared/ui'
import './app-header.css'

/** The main menu holds only "places". Matched by prefix, so that the position shows on lower screens too (/tests/:id, /scripts/edit, /agents/:id) */
const PLACES = [
  { to: '/', label: tx('common.home'), match: (p: string) => p === '/' },
  { to: '/tests', label: tx('common.tests'), match: (p: string) => p.startsWith('/tests') && p !== '/tests/new' },
  { to: '/security', label: tx('security.nav'), match: (p: string) => p.startsWith('/security') },
  { to: '/connection', label: tx('conn.nav'), match: (p: string) => p.startsWith('/connection') },
  { to: '/scripts', label: tx('common.scripts'), match: (p: string) => p.startsWith('/scripts') },
  { to: '/agents', label: tx('common.agents'), match: (p: string) => p.startsWith('/agents') },
]

function HelpMenu() {
  const hints = useTermSettings()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    addEventListener('mousedown', onDown)
    addEventListener('keydown', onKey)
    return () => {
      removeEventListener('mousedown', onDown)
      removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="help-menu" ref={ref}>
      <button
        type="button"
        className={`icon-btn${pathname === '/glossary' ? ' active' : ''}`}
        data-ui="help-menu"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={tx('appHeader.help')}
        title={tx('appHeader.help')}
        onClick={() => setOpen(!open)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
          <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M9.5 9.3a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.2-2.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="12" cy="17.2" r="1.1" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div className="help-menu__pop" role="menu">
          <button
            type="button"
            role="switch"
            aria-checked={hints.enabled}
            className="switch help-menu__row"
            onClick={() => hints.setEnabled(!hints.enabled)}
          >
            <span>{tr('appHeader.showTermExplanations', { small: <small>{tx('appHeader.hoverOverAnUnderlinedTerm')}</small> })}</span>
            <span className="switch__track" aria-hidden>
              <span className="switch__thumb" />
            </span>
          </button>
          <Link to={TUTORIAL_LINK} className="help-menu__row help-menu__link" role="menuitem" onClick={() => setOpen(false)}>{tx('tutorial.start')}</Link>
          <Link to="/glossary" className="help-menu__row help-menu__link" role="menuitem" onClick={() => setOpen(false)}>{tx('appHeader.openTheFullGlossary')}</Link>
          <button
            type="button"
            role="menuitem"
            className="help-menu__row help-menu__link"
            onClick={() => (setOpen(false), replayIntro())}
          >{tx('appHeader.replayTheIntro')}</button>
          <Link to="/settings#mcp" className="help-menu__row help-menu__link" role="menuitem" onClick={() => setOpen(false)}>{tx('common.externalAiMcp')}</Link>
          <div className="help-menu__keys">
            <div>{tx('appHeader.keyboardShortcuts')}</div>
            <dl>
              <dt><kbd>N</kbd></dt>
              <dd>{tx('common.newTest')}</dd>
              <dt><kbd>/</kbd></dt>
              <dd>{tx('appHeader.searchTheTestList')}</dd>
              <dt><kbd>Esc</kbd></dt>
              <dd>{tx('appHeader.closeWindowOrPanel')}</dd>
            </dl>
          </div>
        </div>
      )}
    </div>
  )
}

export function AppHeader() {
  const { pathname } = useLocation()
  const onNew = pathname === '/tests/new'
  return (
    <header className="app-header">
      <Link to="/" className="app-header__brand">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
          <path d="M3 17l5-6 4 4 8-10" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        sgrinder
      </Link>
      <nav className="app-header__nav" aria-label={tx('appHeader.mainMenu')}>
        {PLACES.map((p) => {
          const active = p.match(pathname)
          return (
            <Link key={p.to} data-ui={`nav-${p.to.slice(1) || 'home'}`} to={p.to} className={active ? 'active' : undefined} aria-current={active ? 'page' : undefined}>
              {p.label}
            </Link>
          )
        })}
      </nav>
      <div className="app-header__tools">
        {API_MODE === 'mock' && (
          <span className="app-header__mode" title={tx('appHeader.runWithViteApiHttp')}>{tx('appHeader.mockData')}</span>
        )}
        {!onNew && (
          <Link data-ui="nav-new-test" to="/tests/new" className="btn btn--primary app-header__new" title={tx('appHeader.newTestShortcutN')} aria-label={tx('common.newTest')} aria-keyshortcuts="n">
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden>
              <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
            <span className="app-header__new-label">{tx('common.newTest')}</span>
            <kbd>N</kbd>
          </Link>
        )}
        <LanguageMenu />
        <HelpMenu />
        <NavLink data-ui="nav-settings" to="/settings" className="icon-btn" aria-label={tx('common.settings')} title={tx('common.settings')}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
            <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path
              d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
          </svg>
        </NavLink>
      </div>
    </header>
  )
}
