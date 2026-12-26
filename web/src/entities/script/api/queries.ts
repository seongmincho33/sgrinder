import { useQuery } from '@tanstack/react-query'
import { api } from '@/shared/api'

export const scriptKeys = {
  all: ['scripts'] as const,
  list: () => [...scriptKeys.all, 'list'] as const,
  file: (path: string, rev?: number) => [...scriptKeys.all, 'file', path, rev ?? 'latest'] as const,
  revisions: (path: string) => [...scriptKeys.all, 'revisions', path] as const,
}

/** Mutation key of script validation. The tutorial watches the result to move to its next step */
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

/** Files in the script's folder (and resources, lib below it): nGrinder's Script Resources */
export function resourcesOf(all: { path: string; kind: string }[], script: string): string[] {
  const dir = script.includes('/') ? script.slice(0, script.lastIndexOf('/') + 1) : ''
  return all
    .filter((e) => e.kind === 'file' && e.path !== script && e.path.startsWith(dir) && !e.path.endsWith('.lua'))
    .map((e) => e.path)
}
