import { tx } from '@/shared/i18n'

/** Turns input such as "80, 443 8080" into a list of ports. Returns the text of an invalid value, if any. */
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

/** Whether it is a private IPv4 range of /22 or smaller (the server checks the same) */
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
