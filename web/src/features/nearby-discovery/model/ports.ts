import { tx } from '@/shared/i18n'

/** "80, 443 8080" 같은 입력을 포트 목록으로. 잘못된 값이 있으면 그 글자를 돌려줍니다. */
export function parsePorts(text: string): { ports: number[]; bad: string | null } {
  const parts = text.split(/[\s,]+/).filter(Boolean)
  const ports: number[] = []
  for (const p of parts) {
    const n = Number(p)
    if (!Number.isInteger(n) || n < 1 || n > 65535) return { ports: [], bad: p }
    if (!ports.includes(n)) ports.push(n)
  }
  return { ports, bad: null }
}

/** 사설 IPv4 대역이고 /22 보다 좁은지 (서버도 같은 검사를 합니다) */
export function checkCidr(text: string): string | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/.exec(text.trim())
  if (!m) return tx('nearbyDiscovery.enterAnIpv4RangeFor')
  const [a, b] = [Number(m[1]), Number(m[2])]
  if ([m[1], m[2], m[3], m[4]].some((x) => Number(x) > 255)) return tx('nearbyDiscovery.theAddressIsNotValid')
  const prefix = m[5] === undefined ? 32 : Number(m[5])
  if (prefix > 32) return tx('nearbyDiscovery.thePrefixMustBe0')
  const priv = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  if (!priv) return tx('nearbyDiscovery.onlyPrivateRanges10X')
  if (prefix < 22) return tx('nearbyDiscovery.useARangeNoLarger')
  return null
}
