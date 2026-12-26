export type MapIconKind = 'internet' | 'router' | 'this' | 'other' | 'container'

const PATHS: Record<MapIconKind, React.ReactNode> = {
  internet: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c-5 5-5 12 0 17M12 3.5c5 5 5 12 0 17" />
    </>
  ),
  router: (
    <>
      <rect x="3" y="13" width="18" height="6.5" rx="1.5" />
      <path d="M7 16.3h.01M10.5 16.3h.01M8 13V6M16 13V6" />
    </>
  ),
  this: (
    <>
      <rect x="4.5" y="5" width="15" height="10" rx="1.5" />
      <path d="M2.5 18.5h19" />
    </>
  ),
  other: (
    <>
      <rect x="4" y="4" width="16" height="7" rx="1.5" />
      <rect x="4" y="13" width="16" height="7" rx="1.5" />
      <path d="M7.5 7.5h.01M7.5 16.5h.01M12 7.5h4.5M12 16.5h4.5" />
    </>
  ),
  container: (
    <>
      <path d="M12 3.5l8 4v9l-8 4-8-4v-9z" />
      <path d="M4 7.5l8 4 8-4M12 11.5v9" />
    </>
  ),
}

export function MapIcon({ kind }: { kind: MapIconKind }) {
  return (
    <svg className="netmap__icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {PATHS[kind]}
    </svg>
  )
}
