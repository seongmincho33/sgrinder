import { Outlet } from 'react-router'
import { AppHeader } from '@/widgets/app-header'
import { AssistantPanel } from '@/widgets/assistant-panel'

export function Layout() {
  return (
    <>
      <AppHeader />
      <Outlet />
      <AssistantPanel />
    </>
  )
}
