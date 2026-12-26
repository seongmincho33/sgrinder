import type { EnvVar } from '@/shared/api'
import { useSecurityTargets } from '@/entities/security'
import { tx } from '@/shared/i18n'
import { Card, Checkbox } from '@/shared/ui'

/** On the test form: check the servers of the script once the load has ended */
export function SecurityOption({ content, env, checked, onChange }: { content?: string; env: EnvVar[]; checked: boolean; onChange(v: boolean): void }) {
  const targets = useSecurityTargets(content, env).data
  return (
    <Card data-ui="security-option" title={tx('security.optIn')} sub={tx('security.intro')}>
      <div className="security__start">
        {targets && (targets.length ? (
          <ul className="security__targets">{targets.map((t) => <li key={t}><code>{t}</code></li>)}</ul>
        ) : (
          <p className="card__sub">{tx('security.noTargets')}</p>
        ))}
        {/* Without data-ui on purpose: only a person may confirm this, not the AI assistant */}
        {(checked || !!targets?.length) && <Checkbox label={tx('security.optInConfirm')} checked={checked} onChange={onChange} />}
        <p className="card__sub">{tx('security.looksOnly')}</p>
      </div>
    </Card>
  )
}
