import { useLocation } from 'react-router'
import { changeLanguage, isLanguageCode, languageCode, LANGUAGES, tx } from '@/shared/i18n'
import './language-select.css'

/** Places where typed values exist only on the screen. The script editor is left out because it has its own warning. */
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

/** Select box for the settings screen */
export function LanguageSelect() {
  return <Select className="input" />
}

/** For the header. Shows the current language code next to the globe; pressing it opens the browser's own list. */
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
