/** Whether an address as people type it means the computer itself, such as `localhost:8080` */
export function isLoopback(address: string): boolean {
  const a = address.trim()
  const url = URL.parse(a.includes('://') ? a : `http://${a}`)
  return !!url && /^(localhost|.+\.localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname)
}
