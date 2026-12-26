import { languageCode } from '@/shared/i18n'

const nf0 = new Intl.NumberFormat(languageCode(), { maximumFractionDigits: 0 })
const nf1 = new Intl.NumberFormat(languageCode(), { maximumFractionDigits: 1 })
const nf2 = new Intl.NumberFormat(languageCode(), { maximumFractionDigits: 2 })

export const fmtInt = (v: number) => nf0.format(v)

/** 1234567 → "1.23M" */
export function fmtCompact(v: number): string {
  const a = Math.abs(v)
  if (a >= 1e9) return `${nf2.format(v / 1e9)}B`
  if (a >= 1e6) return `${nf2.format(v / 1e6)}M`
  if (a >= 1e4) return `${nf1.format(v / 1e3)}K`
  return nf0.format(v)
}

/** Latency (ms): decimals when small, seconds when large. */
export function fmtMs(v: number): string {
  if (!Number.isFinite(v)) return '-'
  if (v >= 10_000) return `${nf2.format(v / 1000)} s`
  if (v >= 100) return `${nf0.format(v)} ms`
  if (v >= 10) return `${nf1.format(v)} ms`
  return `${nf2.format(v)} ms`
}

/** Time to first byte. 0 counts as no value: there was no response, or the record is from a version that did not measure it. */
export const fmtTtfb = (v: number | undefined): string => (v ? fmtMs(v) : '-')

export function fmtPct(v: number): string {
  if (!Number.isFinite(v)) return '-'
  if (v === 0) return '0%'
  if (v < 0.0001) return '<0.01%'
  return `${nf2.format(v * 100)}%`
}

export function fmtBytes(v: number): string {
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024
    i++
  }
  return `${nf1.format(v)} ${u[i]}`
}

/** Seconds → "1:05", "1:02:03" */
export function fmtClock(secs: number): string {
  const s = Math.max(0, Math.floor(secs))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

// English spells out the month so that 12/26 and 26/12 cannot be confused, and every language uses the 24-hour clock
const dtf = new Intl.DateTimeFormat(languageCode(), {
  month: languageCode() === 'en' ? 'short' : 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
export const fmtDateTime = (ms: number) => dtf.format(new Date(ms))

export const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : 0)

/** "1m 30s", "1h30m", "90", "500ms" → seconds. 0 if it cannot be read. */
export function parseDurationSecs(s: string): number {
  const t = s.trim()
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t)
  const u: Record<string, number> = { ms: 0.001, s: 1, m: 60, min: 60, h: 3600 }
  let total = 0
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(ms|min|s|m|h)/g)) total += Number(m[1]) * u[m[2]]
  return total
}
