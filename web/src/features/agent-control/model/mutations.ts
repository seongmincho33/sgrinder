import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { agentKeys } from '@/entities/agent'

export function useAgentControl() {
  const qc = useQueryClient()
  const onSettled = () => qc.invalidateQueries({ queryKey: agentKeys.all })
  return {
    approve: useMutation({ mutationFn: (v: { id: string; approved: boolean }) => api.setAgentApproved(v.id, v.approved), onSettled }),
    stop: useMutation({ mutationFn: (ids: string[]) => api.stopAgents(ids), onSettled }),
    update: useMutation({ mutationFn: (ids: string[]) => api.updateAgents(ids), onSettled }),
  }
}
