import { createBrowserRouter } from 'react-router'
import { HomePage } from '@/pages/home'
import { TestsPage } from '@/pages/tests'
import { EditTestPage, NewTestPage } from '@/pages/new-test'
import { TestDetailPage } from '@/pages/test-detail'
import { ScriptsPage } from '@/pages/scripts'
import { ScriptEditPage } from '@/pages/script-edit'
import { AgentsPage } from '@/pages/agents'
import { AgentDetailPage } from '@/pages/agent-detail'
import { DiscoverPage } from '@/pages/discover'
import { ConnectionCheckPage, ConnectionPage } from '@/pages/connection'
import { SecurityCheckPage, SecurityPage } from '@/pages/security'
import { GlossaryPage } from '@/pages/term-index'
import { SettingsPage } from '@/pages/settings'
import { ComparePage } from '@/pages/compare'
import { Layout } from './layout'

export const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/tests', element: <TestsPage /> },
      { path: '/tests/new', element: <NewTestPage /> },
      { path: '/tests/:id', element: <TestDetailPage /> },
      { path: '/tests/:id/edit', element: <EditTestPage /> },
      { path: '/compare', element: <ComparePage /> },
      { path: '/connection', element: <ConnectionPage /> },
      { path: '/connection/:id', element: <ConnectionCheckPage /> },
      { path: '/security', element: <SecurityPage /> },
      { path: '/security/:id', element: <SecurityCheckPage /> },
      { path: '/scripts', element: <ScriptsPage /> },
      { path: '/scripts/edit', element: <ScriptEditPage /> },
      { path: '/agents', element: <AgentsPage /> },
      { path: '/agents/discover', element: <DiscoverPage /> },
      { path: '/agents/:id', element: <AgentDetailPage /> },
      { path: '/glossary', element: <GlossaryPage /> },
      { path: '/settings', element: <SettingsPage /> },
    ],
  },
])
