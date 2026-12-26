import type { ScriptEntry } from '@/shared/api'

/** Files a script reads by name, as in data.csv("users.csv"). Same rule as data_file_names in the engine */
export function dataFileNames(src: string): string[] {
  return [...new Set([...src.matchAll(/data\.(?:csv|text|json)\(\s*["']([^"']+)["']/g)].map((m) => m[1]))]
}

/** The env.NAME values a script reads */
export function envRefs(src: string): string[] {
  return [...new Set([...src.replace(/--.*$/gm, '').matchAll(/\benv\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]))]
}

/** Checks whether the data files exist, relative to the script's folder */
export function dataFileRefs(scriptPath: string, src: string, entries: ScriptEntry[]) {
  const dir = scriptPath.includes('/') ? scriptPath.slice(0, scriptPath.lastIndexOf('/')) : ''
  return dataFileNames(src).map((name) => {
    const path = dir ? `${dir}/${name}` : name
    const e = entries.find((x) => x.path === path && x.kind === 'file')
    return { name, path, found: !!e, size: e?.size ?? 0 }
  })
}
