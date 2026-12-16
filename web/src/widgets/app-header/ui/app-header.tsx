import { NavLink } from 'react-router'
import { API_MODE } from '@/shared/config'
import { useTermSettings } from '@/shared/ui'
import './app-header.css'

export function AppHeader() {
  const hints = useTermSettings()
  return (
    <header className="app-header">
      <NavLink to="/" className="app-header__brand">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
          <path d="M3 17l5-6 4 4 8-10" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        sgrinder
      </NavLink>
      <nav className="app-header__nav" aria-label="주 메뉴">
        <NavLink to="/" end>
          테스트
        </NavLink>
        <NavLink to="/tests/new" title="단축키 N" aria-keyshortcuts="n">
          새 테스트
        </NavLink>
        <NavLink to="/scripts">스크립트</NavLink>
        <NavLink to="/agents">에이전트</NavLink>
        <NavLink to="/glossary">용어 사전</NavLink>
        <NavLink to="/settings">설정</NavLink>
      </nav>
      <button
        type="button"
        className="chip app-header__hints"
        aria-pressed={hints.enabled}
        title="용어에 마우스를 올리면 설명이 뜹니다"
        onClick={() => hints.setEnabled(!hints.enabled)}
      >
        용어 도움말 {hints.enabled ? '켬' : '끔'}
      </button>
      {API_MODE === 'mock' && (
        <span className="app-header__mode" title="VITE_API=http 로 실행하면 실제 엔진 서버에 붙습니다">
          목업 데이터
        </span>
      )}
    </header>
  )
}
