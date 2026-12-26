import { tx } from '@/shared/i18n'
import { DOOR_STATES, STATE_TEXT, type DoorState } from '../model/map'

const GLYPH: Record<DoorState, React.ReactNode> = {
  // A door standing open
  open: <path d="M4 14V2h8v12M4 2l5 2.2V15l-5-1.5" />,
  closed: (
    <>
      <path d="M4 14V2h8v12z" />
      <path d="M9.8 8.2h.01" />
    </>
  ),
  // No entry
  rejected: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M5 8h6" />
    </>
  ),
  // Bricks
  silent: <path d="M1.5 3h13v10h-13zM1.5 6.3h13M1.5 9.7h13M8 3v3.3M4.8 6.3v3.4M11.2 6.3v3.4M8 9.7V13" />,
}

export function DoorGlyph({ state }: { state: DoorState }) {
  return (
    <svg className={`door door--${state}`} viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {GLYPH[state]}
    </svg>
  )
}

/** All checked ports of a device side by side: which doors are open, closed or blocked */
export function DoorStrip({ answers }: { answers: { port: number; state: DoorState }[] }) {
  const label = DOOR_STATES.map((s) => [s, answers.filter((a) => a.state === s).length] as const)
    .filter(([, n]) => n)
    .map(([s, n]) => `${tx(STATE_TEXT[s])} ${n}`)
    .join(', ')
  return (
    <span className="doors">
      <span className="doors__row" aria-hidden>
        {answers.map((a) => (
          <span key={a.port} title={`${a.port}: ${tx(STATE_TEXT[a.state])}`}><DoorGlyph state={a.state} /></span>
        ))}
      </span>
      <span className="doors__count">{label}</span>
    </span>
  )
}
