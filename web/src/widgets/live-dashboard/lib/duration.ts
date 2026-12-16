/** 엔진이 내보내는 humantime 문자열("1m 30s", "2h")을 초로. */
export function parseDurationSecs(s: string): number {
  const u: Record<string, number> = { ms: 0.001, s: 1, m: 60, min: 60, h: 3600 }
  let t = 0
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*(ms|min|s|m|h)/g)) t += Number(m[1]) * u[m[2]]
  return t
}
