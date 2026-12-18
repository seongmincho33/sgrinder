import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { API_MODE } from '@/shared/config'
import { replayIntro } from '@/shared/lib'
import { useTermSettings } from '@/shared/ui'
import './app-header.css'

/** 주 메뉴는 "장소"만. 하위 화면(/tests/:id, /scripts/edit, /agents/:id)에서도 위치가 보이게 prefix 로 활성화 */
const PLACES = [
  { to: '/', label: '홈', match: (p: string) => p === '/' },
  { to: '/tests', label: '테스트', match: (p: string) => p.startsWith('/tests') && p !== '/tests/new' },
  { to: '/scripts', label: '스크립트', match: (p: string) => p.startsWith('/scripts') },
  { to: '/agents', label: '에이전트', match: (p: string) => p.startsWith('/agents') },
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
        aria-haspopup="true"
        aria-expanded={open}
        aria-label="도움말"
        title="도움말"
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
            <span>
              용어 설명 띄우기
              <small>밑줄 친 용어에 마우스를 올리면 뜻이 보입니다</small>
            </span>
            <span className="switch__track" aria-hidden>
              <span className="switch__thumb" />
            </span>
          </button>
          <Link to="/glossary" className="help-menu__row help-menu__link" role="menuitem" onClick={() => setOpen(false)}>
            용어 사전 전체 보기
          </Link>
          <button
            type="button"
            role="menuitem"
            className="help-menu__row help-menu__link"
            onClick={() => (setOpen(false), replayIntro())}
          >
            시작 화면 다시 보기
          </button>
          <Link to="/settings#mcp" className="help-menu__row help-menu__link" role="menuitem" onClick={() => setOpen(false)}>
            외부 AI 연결 (MCP)
          </Link>
          <div className="help-menu__keys">
            <div>단축키</div>
            <dl>
              <dt><kbd>N</kbd></dt>
              <dd>새 테스트</dd>
              <dt><kbd>/</kbd></dt>
              <dd>테스트 목록 검색</dd>
              <dt><kbd>Esc</kbd></dt>
              <dd>창·패널 닫기</dd>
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
      <nav className="app-header__nav" aria-label="주 메뉴">
        {PLACES.map((p) => {
          const active = p.match(pathname)
          return (
            <Link key={p.to} to={p.to} className={active ? 'active' : undefined} aria-current={active ? 'page' : undefined}>
              {p.label}
            </Link>
          )
        })}
      </nav>
      <div className="app-header__tools">
        {API_MODE === 'mock' && (
          <span className="app-header__mode" title="VITE_API=http 로 실행하면 실제 엔진 서버에 붙습니다">
            목업 데이터
          </span>
        )}
        {!onNew && (
          <Link to="/tests/new" className="btn btn--primary app-header__new" title="새 테스트 (단축키 N)" aria-label="새 테스트" aria-keyshortcuts="n">
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden>
              <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
            <span className="app-header__new-label">새 테스트</span>
            <kbd>N</kbd>
          </Link>
        )}
        <HelpMenu />
        <NavLink to="/settings" className="icon-btn" aria-label="설정" title="설정">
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
