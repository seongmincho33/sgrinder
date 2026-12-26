import { useEffect } from 'react'
import { Outlet, useNavigate } from 'react-router'
import { AppHeader } from '@/widgets/app-header'
import { AssistantPanel } from '@/widgets/assistant-panel'
import { IntroSplash } from '@/widgets/intro-splash'
import { McpApprovals } from '@/widgets/mcp-approvals'
import { PointerLayer } from '@/shared/screen'

/** 입력 중이 아닐 때만 쓰는 단축키: N = 새 테스트 (목록의 / = 검색은 목록에서) */
function useShortcuts() {
  const nav = useNavigate()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable], .cm-editor')) return
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault()
        nav('/tests/new')
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [nav])
}

export function Layout() {
  useShortcuts()
  return (
    <>
      <AppHeader />
      <Outlet />
      <PointerLayer />
      <AssistantPanel />
      <IntroSplash />
      <McpApprovals />
    </>
  )
}
