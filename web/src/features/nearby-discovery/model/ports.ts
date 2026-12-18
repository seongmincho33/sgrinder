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
  if (!m) return 'IPv4 대역으로 적어 주세요 (예: 10.0.1.0/24)'
  const [a, b] = [Number(m[1]), Number(m[2])]
  if ([m[1], m[2], m[3], m[4]].some((x) => Number(x) > 255)) return '주소가 올바르지 않습니다'
  const prefix = m[5] === undefined ? 32 : Number(m[5])
  if (prefix > 32) return '접두사는 0~32 입니다'
  const priv = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  if (!priv) return '사설 대역(10.x, 172.16~31.x, 192.168.x)만 탐색할 수 있습니다'
  if (prefix < 22) return '/22 (주소 1024개)보다 좁게 잡아 주세요'
  return null
}
