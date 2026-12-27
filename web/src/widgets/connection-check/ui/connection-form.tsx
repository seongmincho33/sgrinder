import { type FormEvent, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useConnectionOptions, useStartConnection } from '@/entities/connection'
import { serverText, tr, tx } from '@/shared/i18n'
import { isLoopback } from '@/shared/lib'
import { Alert, Button, Card, Checkbox, Field, Labeled } from '@/shared/ui'

/** Names one address and starts a check of the way to it. `given` comes from "check again" */
export function ConnectionForm({ given }: { given: { address?: string; ip?: string; expect?: string; tries?: string } }) {
  const nav = useNavigate()
  const options = useConnectionOptions().data
  const start = useStartConnection()
  // A second Enter can come before the button shows as disabled
  const sending = useRef(false)
  const [address, setAddress] = useState(given.address ?? '')
  const [ip, setIp] = useState(given.ip ?? '')
  const [expect, setExpect] = useState(given.expect ?? '')
  const [tries, setTries] = useState(given.tries ?? '20')
  /** Agents that were checked or unchecked by hand */
  const [set, setSet] = useState<Record<string, boolean>>({})

  const agents = options?.agents ?? []
  const max = options?.max_agents ?? 0
  // An agent in a container has a localhost of its own, so one outside is the better choice
  const outside = !ip.trim() && isLoopback(address) && agents.some((a) => a.localhost_is_computer)
  // The first ones look, as many as may. Unchecking one lets the next one in
  const chosen = agents.filter((a) => set[a.id] ?? (!outside || a.localhost_is_computer)).slice(0, max)
  const blocked = options?.load_test_running ? 'load' : options && !agents.length ? 'agent' : null
  const ok = !!address.trim() && !blocked && !!options && chosen.length > 0

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ok || sending.current) return
    sending.current = true
    start.mutate(
      { address, ip: ip || undefined, expect: expect || undefined, tries: Number(tries), agent_ids: chosen.map((a) => a.id) },
      { onSuccess: (c) => nav(`/connection/${c.id}`), onSettled: () => (sending.current = false) },
    )
  }

  return (
    <Card data-ui="connection-form">
      <form className="conn-form" onSubmit={submit}>
        <Field
          label={tx('conn.address')}
          hint={tx('conn.addressHint')}
          data-ui="connection-address"
          value={address}
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="https://shop.example.com"
          onChange={(e) => setAddress(e.target.value)}
        />
        {!!options?.servers.length && (
          <div className="conn-form__recent">
            <span className="card__sub">{tx('security.recent')}</span>
            {options.servers.map((s) => (
              <button
                key={s.address}
                type="button"
                className="chip"
                title={s.test_name}
                aria-pressed={s.address === address}
                onClick={() => (setAddress(s.address), setIp(s.ip ?? ''))}
              >
                {s.address}
              </button>
            ))}
          </div>
        )}
        <details className="advanced" open={!!(given.ip || given.expect) || undefined}>
          <summary>{tx('conn.more')}</summary>
          <div className="form-grid">
            <Field label={tx('conn.expect')} hint={tx('conn.expectHint')} data-ui="connection-expect" value={expect} maxLength={200} autoComplete="off" onChange={(e) => setExpect(e.target.value)} />
            <Labeled label={tx('conn.tries')}>
              <select className="input" data-ui="connection-tries" value={tries} onChange={(e) => setTries(e.target.value)}>
                <option value="20">{tx('conn.tries20')}</option>
                <option value="60">{tx('conn.tries60')}</option>
                <option value="300">{tx('conn.tries300')}</option>
              </select>
            </Labeled>
            <Field label={tx('security.ip')} hint={tx('security.ipHint')} data-ui="connection-ip" value={ip} placeholder="192.168.0.7" autoComplete="off" onChange={(e) => setIp(e.target.value)} />
            {agents.length > 1 && (
              <fieldset className="conn-form__agents">
                <legend className="field__label">{tx('conn.agents')}</legend>
                {agents.map((a) => {
                  const on = chosen.includes(a)
                  return (
                    <Checkbox
                      key={a.id}
                      label={a.name}
                      checked={on}
                      disabled={!on && chosen.length >= max}
                      onChange={(v) => setSet({ ...set, [a.id]: v })}
                    />
                  )
                })}
                <span className="field__hint">{tx('conn.agentsHint', { n: max })}</span>
              </fieldset>
            )}
          </div>
        </details>
        {outside && agents.some((a) => !a.localhost_is_computer) && <p className="card__sub">{tx('conn.localhostPicked')}</p>}
        {blocked === 'load' && <Alert tone="info">{serverText("A load test is running. Check the connection after it ends so the measurements aren't disturbed")}</Alert>}
        {blocked === 'agent' && <Alert tone="warning">{tr('conn.noAgent', { link: <Link to="/agents">{tx('common.agents')}</Link> })}</Alert>}
        {start.error && <Alert tone="critical">{serverText(start.error.message)}</Alert>}
        <Button type="submit" variant="primary" data-ui="connection-start" disabled={!ok || start.isPending}>{tx('conn.start')}</Button>
        <p className="card__sub">{tx('conn.light')}</p>
      </form>
    </Card>
  )
}
