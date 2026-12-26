import { useLocation } from 'react-router'
import { changeLanguage, isLanguageCode, languageCode, LANGUAGES, tx } from '@/shared/i18n'
import './language-select.css'

/** 입력한 값이 화면에만 있는 곳. 스크립트 편집기는 자체 이탈 경고가 있어 뺍니다. */
const HAS_DRAFT = /^\/tests\/(new|[^/]+\/edit)$/

function Select({ className }: { className: string }) {
  const { pathname } = useLocation()
  return (
    <select
      className={className}
      aria-label={tx('appHeader.language')}
      value={languageCode()}
      onChange={(e) => {
        const next = e.target.value
        if (!isLanguageCode(next)) return
        if (HAS_DRAFT.test(pathname) && !confirm(tx('common.languageReloadWarning'))) return
        changeLanguage(next)
      }}
    >
      {LANGUAGES.map((l) => (
        <option key={l.code} value={l.code} lang={l.code}>
          {l.label}
        </option>
      ))}
    </select>
  )
}

/** 설정 화면용 선택 상자 */
export function LanguageSelect() {
  return <Select className="input" />
}

/** 헤더용. 지구본 옆에 지금 언어 코드를 보이고, 누르면 브라우저 기본 목록이 열립니다. */
export function LanguageMenu() {
  return (
    <span className="lang-menu" title={tx('appHeader.language')}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
        <circle cx="12" cy="12" r="9.5" />
        <path d="M2.5 12h19M12 2.5c2.6 2.7 4 6 4 9.5s-1.4 6.8-4 9.5c-2.6-2.7-4-6-4-9.5s1.4-6.8 4-9.5z" />
      </svg>
      <span aria-hidden>{languageCode().split('-')[0].toUpperCase()}</span>
      <Select className="lang-menu__select" />
    </span>
  )
}
