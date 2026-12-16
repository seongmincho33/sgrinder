import { createBrowserRouter } from 'react-router'
import { TestsPage } from '@/pages/tests'
import { NewTestPage } from '@/pages/new-test'
import { TestDetailPage } from '@/pages/test-detail'
import { Layout } from './layout'

export const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <TestsPage /> },
      { path: '/tests/new', element: <NewTestPage /> },
      { path: '/tests/:id', element: <TestDetailPage /> },
    ],
  },
])
