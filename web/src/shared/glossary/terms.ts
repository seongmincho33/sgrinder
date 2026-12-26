import { currentLocale, type MessageKey, type TermTexts } from '@/shared/i18n'

/**
 * 용어 사전의 뼈대: 분류와 '함께 보기'. 글(제목, 요약, 본문)은 언어마다 shared/i18n/locales/<언어>/terms.ts 에 있습니다.
 * 본문에서 [[id]] 또는 [[id|보일 글자]] 로 다른 용어를 걸면, 툴팁 안에서도 그 용어에 마우스를 올려 다음 툴팁을 열 수 있습니다.
 */
export type TermCategory = 'metric' | 'load' | 'component' | 'script' | 'error' | 'monitoring'

export const CATEGORY_LABEL: Record<TermCategory, MessageKey> = {
  metric: 'termIndex.metrics',
  load: 'termIndex.loadSettings',
  component: 'termIndex.components',
  script: 'common.scripts',
  error: 'common.errors',
  monitoring: 'common.monitoring',
}

export type TermId = keyof TermTexts

interface TermMeta {
  category: TermCategory
  /** 보면 좋은 다른 용어 */
  see?: TermId[]
}

export interface GlossaryTerm extends TermMeta {
  title: string
  summary: string
  body: string
}

const META: Record<TermId, TermMeta> = {
  tps: { category: 'metric', see: ['peak-tps', 'littles-law', 'sampling-interval'] },
  'peak-tps': { category: 'metric' },
  mtt: { category: 'metric', see: ['stddev', 'percentile', 'mttfb'] },
  mttfb: { category: 'metric' },
  percentile: { category: 'metric', see: ['p50', 'p95', 'p99'] },
  p50: { category: 'metric' },
  p95: { category: 'metric' },
  p99: { category: 'metric' },
  stddev: { category: 'metric' },
  'hdr-histogram': { category: 'metric' },
  'error-rate': { category: 'error', see: ['error-kinds', 'check'] },
  'error-kinds': { category: 'error' },
  'script-error': { category: 'error' },
  check: { category: 'script' },
  request: { category: 'script' },
  iteration: { category: 'script' },
  vuser: { category: 'load', see: ['ramp-up', 'agent'] },
  'littles-law': { category: 'metric' },
  'think-time': { category: 'script' },
  saturation: { category: 'metric' },
  'ramp-up': { category: 'load', see: ['safe-distribution', 'ignore-samples'] },
  slo: { category: 'metric', see: ['error-rate', 'p95', 'tps'] },
  threshold: { category: 'load' },
  agent: { category: 'component', see: ['region', 'safe-distribution'] },
  controller: { category: 'component' },
  region: { category: 'component' },
  'target-host': { category: 'monitoring' },
  monitoring: { category: 'monitoring' },
  bandwidth: { category: 'metric' },
  'sampling-interval': { category: 'load' },
  'ignore-samples': { category: 'load' },
  'safe-distribution': { category: 'load' },
  'too-many-errors': { category: 'load' },
  'graceful-stop': { category: 'load' },
  timeout: { category: 'load' },
  param: { category: 'script' },
  insecure: { category: 'load' },
  script: { category: 'script', see: ['validation', 'resource'] },
  lua: { category: 'script' },
  json: { category: 'script' },
  validation: { category: 'script' },
  revision: { category: 'script' },
  resource: { category: 'script' },
  schedule: { category: 'load' },
  timeline: { category: 'metric' },
  'env-var': { category: 'script', see: ['secret', 'data-file'] },
  secret: { category: 'script' },
  'data-file': { category: 'script', see: ['env-var'] },
  'load-model': { category: 'load', see: ['arrival-rate', 'littles-law'] },
  'arrival-rate': { category: 'load', see: ['dropped-iterations', 'coordinated-omission'] },
  'dropped-iterations': { category: 'metric' },
  'coordinated-omission': { category: 'metric' },
  'auto-stop': { category: 'load', see: ['slo', 'too-many-errors'] },
  baseline: { category: 'metric' },
  'error-sample': { category: 'error' },
  'agent-saturation': { category: 'monitoring', see: ['saturation'] },
  cidr: { category: 'component', see: ['ip-address', 'discovery'] },
  'ip-address': { category: 'component', see: ['port', 'cidr'] },
  port: { category: 'component', see: ['ip-address', 'firewall'] },
  tls: { category: 'component' },
  firewall: { category: 'component', see: ['port'] },
  discovery: { category: 'component', see: ['cidr', 'openapi'] },
  openapi: { category: 'component' },
}

export const TERMS = Object.fromEntries(
  (Object.keys(META) as TermId[]).map((id) => [id, { ...META[id], ...currentLocale().terms[id] }]),
) as Record<TermId, GlossaryTerm>

export const isTermId = (id: string): id is TermId => id in TERMS

export type BodyPart = { text: string } | { term: TermId; label: string }

/** [[id]] / [[id|글자]] 를 나눔 */
export function parseBody(body: string): BodyPart[] {
  const out: BodyPart[] = []
  const re = /\[\[([a-z0-9-]+)(?:\|([^\]]+))?\]\]/g
  let last = 0
  for (const m of body.matchAll(re)) {
    if (m.index > last) out.push({ text: body.slice(last, m.index) })
    const id = m[1]
    if (isTermId(id)) out.push({ term: id, label: m[2] ?? TERMS[id].title })
    else out.push({ text: m[2] ?? id })
    last = m.index + m[0].length
  }
  if (last < body.length) out.push({ text: body.slice(last) })
  return out
}
