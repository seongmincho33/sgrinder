import { useQuery } from '@tanstack/react-query'
import { api } from '@/shared/api'

export const agentKeys = {
  all: ['agents'] as const,
  list: () => [...agentKeys.all, 'list'] as const,
  monitor: (id: string) => [...agentKeys.all, 'monitor', id] as const,
}

/** Re-reads agent states every few seconds, like nGrinder */
export const useAgents = (refreshMs = 3000) =>
  useQuery({ queryKey: agentKeys.list(), queryFn: () => api.listAgents(), refetchInterval: refreshMs })

export const useAgentMonitor = (id: string, refreshMs = 2000) =>
  useQuery({ queryKey: agentKeys.monitor(id), queryFn: () => api.agentMonitor(id), refetchInterval: refreshMs })
