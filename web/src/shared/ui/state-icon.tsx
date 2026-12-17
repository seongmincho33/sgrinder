export type StateIconKind = 'clock' | 'pulse' | 'pause' | 'check' | 'stop' | 'x' | 'slash' | 'dot' | 'hollow' | 'sync'

/**
 * 상태 아이콘. 색만으로 상태를 구분하지 않도록 모양이 모두 다릅니다
 * (예약 = 시계, 실행 = 깜빡이는 점, 완료 = 체크, 실패 = X …). 색은 currentColor.
 */
export function StateIcon({ kind }: { kind: StateIconKind }) {
  const common = { width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': true, className: `state-icon state-icon--${kind}` }
  switch (kind) {
    case 'clock':
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6 3.5V6l1.8 1.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      )
    case 'pulse':
    case 'dot':
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="4" fill="currentColor" />
        </svg>
      )
    case 'hollow':
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      )
    case 'pause':
      return (
        <svg {...common}>
          <path d="M4 2.5v7M8 2.5v7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      )
    case 'check':
      return (
        <svg {...common}>
          <path d="M2.2 6.3l2.4 2.4 5.2-5.4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'stop':
      return (
        <svg {...common}>
          <rect x="2.5" y="2.5" width="7" height="7" rx="1.2" fill="currentColor" />
        </svg>
      )
    case 'x':
      return (
        <svg {...common}>
          <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        </svg>
      )
    case 'slash':
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M3 9l6-6" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      )
    case 'sync':
      return (
        <svg {...common}>
          <path d="M9.5 4.5A3.8 3.8 0 0 0 2.6 4M2.5 7.5a3.8 3.8 0 0 0 6.9.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M9.8 2v2.7H7.1M2.2 10V7.3h2.7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
  }
}
