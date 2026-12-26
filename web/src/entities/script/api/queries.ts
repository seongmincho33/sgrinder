import { useQuery } from '@tanstack/react-query'
import { api } from '@/shared/api'

export const scriptKeys = {
  all: ['scripts'] as const,
  list: () => [...scriptKeys.all, 'list'] as const,
  file: (path: string, rev?: number) => [...scriptKeys.all, 'file', path, rev ?? 'latest'] as const,
  revisions: (path: string) => [...scriptKeys.all, 'revisions', path] as const,
}

/** 스크립트 검증 mutation 의 키. 튜토리얼이 검증 결과를 보고 다음 단계로 넘어감 */
export const validateScriptKey = ['validate-script'] as const

export const useScripts = () => useQuery({ queryKey: scriptKeys.list(), queryFn: () => api.listScripts() })

export const useScriptFile = (path: string | null, revision?: number) =>
  useQuery({
    queryKey: scriptKeys.file(path ?? '', revision),
    queryFn: () => api.getScript(path!, revision),
    enabled: !!path,
  })

export const useScriptRevisions = (path: string | null) =>
  useQuery({ queryKey: scriptKeys.revisions(path ?? ''), queryFn: () => api.listRevisions(path!), enabled: !!path })

/** 스크립트와 같은 폴더(와 그 아래 resources, lib)에 있는 파일: nGrinder 의 Script Resources */
export function resourcesOf(all: { path: string; kind: string }[], script: string): string[] {
  const dir = script.includes('/') ? script.slice(0, script.lastIndexOf('/') + 1) : ''
  return all
    .filter((e) => e.kind === 'file' && e.path !== script && e.path.startsWith(dir) && !e.path.endsWith('.lua'))
    .map((e) => e.path)
}
