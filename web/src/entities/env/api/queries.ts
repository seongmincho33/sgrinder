import { useQuery } from '@tanstack/react-query'
import { api } from '@/shared/api'

export const envKeys = { all: ['env'] as const }

/** Global variables and secrets (for a secret, only the name and last two characters) */
export function useGlobalEnv() {
  return useQuery({ queryKey: envKeys.all, queryFn: () => api.listEnv() })
}
