import type { NetInfo } from '@/shared/api'

/** Whether an IPv4 address belongs to the public internet: not private, shared by a provider or VPN (100.64/10), link-local, reserved or local */
export function isPublicAddress(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number)
  if (ip.split('.').length !== 4 || a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if ((a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19))) return false
  return !(a === 192 && b === 168)
}

/** The public address a computer has itself, without a device in between that translates */
export const ownPublicAddress = (networks: NetInfo[]) => networks.find((n) => !n.container && isPublicAddress(n.addr))?.addr ?? null
