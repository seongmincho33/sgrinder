import type { ScriptEntry } from '@/shared/api'

/** data.csv("users.csv") 처럼 스크립트가 이름으로 읽는 파일. 엔진의 data_file_names 와 같은 규칙 */
export function dataFileNames(src: string): string[] {
  return [...new Set([...src.matchAll(/data\.(?:csv|text|json)\(\s*["']([^"']+)["']/g)].map((m) => m[1]))]
}

/** 스크립트에서 읽는 env.NAME 들 */
export function envRefs(src: string): string[] {
  return [...new Set([...src.replace(/--.*$/gm, '').matchAll(/\benv\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]))]
}

/** 데이터 파일을 스크립트 폴더 기준으로 찾아 있는지 확인 */
export function dataFileRefs(scriptPath: string, src: string, entries: ScriptEntry[]) {
  const dir = scriptPath.includes('/') ? scriptPath.slice(0, scriptPath.lastIndexOf('/')) : ''
  return dataFileNames(src).map((name) => {
    const path = dir ? `${dir}/${name}` : name
    const e = entries.find((x) => x.path === path && x.kind === 'file')
    return { name, path, found: !!e, size: e?.size ?? 0 }
  })
}
