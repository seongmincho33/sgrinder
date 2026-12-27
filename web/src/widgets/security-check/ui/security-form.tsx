import { type FormEvent, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useSecurityOptions, useStartSecurity } from '@/entities/security'
import { serverText, tr, tx } from '@/shared/i18n'
import { hostOf, isLoopback } from '@/shared/lib'
import { Alert, Button, Card, Checkbox, Field, Labeled } from '@/shared/ui'

/** Names one server and starts a check of it. `test`: suggest the servers of that load test */
export function SecurityForm({ test, address: given, ip: givenIp }: { test?: string; address?: string; ip?: string }) {
  const nav = useNavigate()
  const options = useSecurityOptions(test, true).data
  const start = useStartSecurity()
  // A second Enter can come before the button shows as disabled
  const sending = useRef(false)
  // null: not touched yet, so what the link or the test brought along is shown
  const [typed, setTyped] = useState<{ address: string; ip: string } | null>(given ? { address: given, ip: givenIp ?? '' } : null)
  const [agent, setAgent] = useState('')
  // The address that was confirmed. Another address needs another confirmation
  const [confirmed, setConfirmed] = useState<string | null>(null)

  const servers = options?.servers ?? []
  const first = test ? servers[0] : undefined
  const { address, ip } = typed ?? { address: first?.address ?? '', ip: first?.ip ?? '' }
  const target = `${address.trim()} ${ip.trim()}`
  const ok = confirmed === target && !!address.trim()
  const blocked = options?.load_test_running ? 'load' : options && !options.agents.length ? 'agent' : null

  // localhost is a different computer for every agent, so say which one it will be
  const local = options?.agents.filter((a) => (agent ? a.id === agent : a.localhost)) ?? []
  const loopback = !isLoopback(address, ip) || !options?.agents.length ? null
    : local[0]?.localhost ? (agent || local.length === 1 ? tx('security.localhostAgent', { agent: local[0].name }) : tx('security.localhostAny'))
    : tx('security.localhostDocker')

  const setAddress = (a: string) => setTyped({ address: a, ip: hostOf(a) === hostOf(address) ? ip : '' })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ok || blocked || sending.current) return
    sending.current = true
    start.mutate(
      { address, ip: ip || undefined, agent_id: agent || undefined },
      { onSuccess: (c) => nav(`/security/${c.id}`), onSettled: () => (sending.current = false) },
    )
  }

  return (
    <Card data-ui="security-form">
      <form className="security__start" onSubmit={submit}>
        <Field
          label={tx('security.address')}
          hint={tx('security.addressHint')}
          data-ui="security-address"
          value={address}
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="https://shop.example.com"
          onChange={(e) => setAddress(e.target.value)}
        />
        {loopback && <Alert tone="info">{loopback}</Alert>}
        {servers.length > 0 && (
          <div className="security__recent">
            <span className="card__sub">{tx(test ? 'security.fromTest' : 'security.recent')}</span>
            {servers.map((s) => (
              <button
                key={s.address}
                type="button"
                className="chip"
                title={s.test_name}
                aria-pressed={s.address === address}
                onClick={() => setTyped({ address: s.address, ip: s.ip ?? '' })}
              >
                {s.address}
              </button>
            ))}
          </div>
        )}
        <details className="advanced" open={!!ip || undefined}>
          <summary>{tx('security.more')}</summary>
          <div className="form-grid">
            <Labeled label={tx('security.agent')}>
              <select className="input" data-ui="security-agent" value={agent} onChange={(e) => setAgent(e.target.value)}>
                <option value="">{tx('security.agentAuto')}</option>
                {options?.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Labeled>
            <Field
              label={tx('security.ip')}
              hint={tx('security.ipHint')}
              data-ui="security-ip"
              value={ip}
              placeholder="192.168.0.7"
              autoComplete="off"
              onChange={(e) => setTyped({ address, ip: e.target.value })}
            />
          </div>
        </details>
        {/* Without data-ui on purpose: only a person may confirm this, not the AI assistant */}
        <Checkbox label={tx('security.confirm')} checked={ok} disabled={!address.trim()} onChange={(v) => setConfirmed(v ? target : null)} />
        {blocked === 'load' && <Alert tone="info">{serverText("A load test is running. Check security after it ends so the measurements aren't disturbed")}</Alert>}
        {blocked === 'agent' && <Alert tone="warning">{tr('security.noAgent', { link: <Link to="/agents">{tx('common.agents')}</Link> })}</Alert>}
        {start.error && <Alert tone="critical">{serverText(start.error.message)}</Alert>}
        <Button type="submit" variant="primary" data-ui="security-start" disabled={!ok || !!blocked || start.isPending}>{tx('security.start')}</Button>
        <p className="card__sub">{tx('security.looksOnly')}</p>
      </form>
    </Card>
  )
}
