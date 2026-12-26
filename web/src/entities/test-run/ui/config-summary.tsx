import type { ReactNode } from 'react'
import type { TestConfig } from '@/shared/api'
import { tx } from '@/shared/i18n'
import type { TermId } from '@/shared/glossary'
import { Term } from '@/shared/ui'

/** Test settings, read-only. */
export function ConfigSummary({ config: c, revision }: { config: TestConfig; revision?: number }) {
  const r = c.ramp_up
  const items: [string, string, TermId?][] = [
    [tx('common.agents'), tx('testRun.nAgentsRegion', { n: c.agents, region: c.region ? ` (${c.region})` : '' }), 'agent'],
    [tx('testRun.vusersPerAgent'), String(c.vusers_per_agent), 'vuser'],
    [tx('testRun.totalVusers'), String(c.agents * c.vusers_per_agent)],
    [tx('common.script'), `${c.script_path} @r${revision ?? c.script_revision ?? tx('testRun.latest')}`, 'script'],
    [tx('common.stopCondition'), c.threshold === 'duration' ? tx('testRun.afterDuration', { duration: c.duration }) : tx('common.iterationsPerVuser', { n: c.iterations ?? 0 }), 'threshold'],
    [tx('common.rampUp'), r.enabled ? tx('testRun.startWithAddEveryInitial', { initial: r.initial, interval: r.interval, step: r.step, sleep: r.initial_sleep }) : tx('testRun.off'), 'ramp-up'],
    [tx('common.targetHosts'), c.target_hosts.length ? c.target_hosts.map((h) => (h.ip ? `${h.domain}=${h.ip}` : h.domain)).join(', ') : '-', 'target-host'],
    [tx('common.samplingInterval'), tx('testRun.nSeconds', { n: c.sampling_interval }), 'sampling-interval'],
    [tx('common.ignoredSamples'), tx('common.n', { n: c.ignore_samples }), 'ignore-samples'],
    [tx('testRun.startAgentsOneByOne'), c.safe_distribution ? tx('testRun.on') : tx('testRun.off'), 'safe-distribution'],
    [tx('testRun.keepGoingDespiteErrors'), c.ignore_too_many_errors ? tx('testRun.on') : tx('testRun.off'), 'too-many-errors'],
    ['param', c.param || '-', 'param'],
    [tx('common.requestTimeout'), c.timeout, 'timeout'],
    ['graceful stop', c.graceful_stop, 'graceful-stop'],
    [tx('security.optIn'), c.security_check ? tx('testRun.on') : tx('testRun.off')],
    [tx('testRun.skipTlsVerification'), c.insecure ? tx('testRun.on') : tx('testRun.off'), 'insecure'],
  ]
  return (
    <dl className="dl">
      {items.map(([k, v, term]) => (
        <div key={k}>
          <dt>{term ? <Term id={term}>{k}</Term> : (k as ReactNode)}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}
