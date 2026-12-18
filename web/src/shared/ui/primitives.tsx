import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
import { useId } from 'react'

type Variant = 'default' | 'primary' | 'danger' | 'ghost'

export function Button({
  variant = 'default',
  size,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' }) {
  const cls = ['btn', variant !== 'default' && `btn--${variant}`, size && `btn--${size}`, className]
    .filter(Boolean)
    .join(' ')
  return <button type="button" className={cls} {...rest} />
}

export function Card({
  title,
  sub,
  actions,
  children,
  className,
}: {
  title?: ReactNode
  sub?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={['card', className].filter(Boolean).join(' ')}>
      {(title || actions) && (
        <header className="card__head">
          <div>
            {title && <h2 className="card__title">{title}</h2>}
            {sub && <div className="card__sub">{sub}</div>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  )
}

export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: ReactNode
  value: ReactNode
  hint?: ReactNode
  tone?: 'critical'
}) {
  return (
    <div className={['stat', tone && `stat--${tone}`].filter(Boolean).join(' ')}>
      <span className="stat__label">{label}</span>
      <span className="stat__value">{value}</span>
      {hint && <span className="stat__hint">{hint}</span>}
    </div>
  )
}

export function Field({
  label,
  hint,
  error,
  suffix,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; hint?: string; error?: string; suffix?: ReactNode }) {
  const id = useId()
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input id={id} className="input" style={{ flex: 1 }} aria-invalid={!!error} {...input} />
        {suffix && <span className="field__suffix">{suffix}</span>}
      </div>
      {error ? <span className="field__error">{error}</span> : hint && <span className="field__hint">{hint}</span>}
    </div>
  )
}

/** label 로 감싼 select/textarea 등 */
export function Labeled({ label, hint, error, children }: { label: ReactNode; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
      {error ? <span className="field__error">{error}</span> : hint && <span className="field__hint">{hint}</span>}
    </label>
  )
}

export function Checkbox({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <label className="checkbox">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

export function Tabs<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T
  onChange(v: T): void
  items: { value: T; label: ReactNode }[]
}) {
  return (
    <div className="tabs" role="tablist">
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          role="tab"
          className="tab"
          aria-selected={it.value === value}
          onClick={() => onChange(it.value)}
        >
          {it.label}
        </button>
      ))}
    </div>
  )
}

export function Alert({ tone, children }: { tone?: 'critical' | 'warning' | 'good' | 'info'; children: ReactNode }) {
  return (
    <div className={['alert', tone && `alert--${tone}`].filter(Boolean).join(' ')} role={tone === 'critical' ? 'alert' : 'status'}>
      <div className="alert__body">{children}</div>
    </div>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>
