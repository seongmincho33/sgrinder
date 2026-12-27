/** Host part of an address as people type it, without the port */
export function hostOf(address: string): string {
  const h = address.trim().replace(/^\w+:\/\//, '').replace(/[/?#].*$/, '').replace(/^.*@/, '').toLowerCase()
  return /^\[.*\]/.exec(h)?.[0] ?? h.replace(/:\d*$/, '')
}

/** Whether an address means the computer that opens it (localhost). A given IP decides instead of the name */
export function isLoopback(address: string, ip?: string | null): boolean {
  const h = (ip?.trim() || hostOf(address)).replace(/^\[|\]$/g, '').replace(/\.$/, '')
  return h === '::1' || /^127(\.\d{1,3}){3}$/.test(h) || /^(.+\.)?localhost$/.test(h)
}
