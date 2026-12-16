import { NavLink } from 'react-router'
import { API_MODE } from '@/shared/config'
import './app-header.css'

export function AppHeader() {
  return (
    <header className="app-header">
      <NavLink to="/" className="app-header__brand">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
          <path d="M3 17l5-6 4 4 8-10" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        sgrinder
      </NavLink>
      <nav className="app-header__nav">
        <NavLink to="/" end>
          테스트
        </NavLink>
        <NavLink to="/tests/new">새 테스트</NavLink>
        <NavLink to="/scripts">스크립트</NavLink>
        <NavLink to="/agents">에이전트</NavLink>
      </nav>
      {API_MODE === 'mock' && (
        <span className="app-header__mode" title="VITE_API=http 로 실행하면 실제 엔진 서버에 붙습니다">
          목업 데이터
        </span>
      )}
    </header>
  )
}
