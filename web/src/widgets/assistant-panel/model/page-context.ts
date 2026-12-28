import { matchPath } from 'react-router'
import type { PageContext } from '@/shared/api'
import { tx } from '@/shared/i18n'

interface PageInfo {
  context: PageContext
  /** Questions worth asking on this screen */
  suggestions: string[]
}

const GENERAL = [tx('assistantPanel.imNewToLoadTesting'), tx('assistantPanel.explainHowTpsVusersAnd')]

/** Turns the current screen into information for the AI. */
export function pageInfo(pathname: string, search: string): PageInfo {
  const params = new URLSearchParams(search)
  const path = pathname + search
  const m = (p: string) => matchPath(p, pathname)

  if (m('/tests/new'))
    return {
      context: { path, title: tx('common.newTest') },
      suggestions: [tx('assistantPanel.imNewToThisWhat'), tx('screen.askFillIn'), tx('assistantPanel.whatsAGoodRampUp'), ...GENERAL.slice(0, 1)],
    }
  const test = m('/tests/:id')
  if (test)
    return {
      context: { path, title: tx('assistantPanel.testDetails'), test_id: test.params.id },
      suggestions: [tx('assistantPanel.explainThisTestsResults'), tx('screen.askPointOut'), tx('assistantPanel.findTheBottleneck'), tx('assistantPanel.whatConditionsShouldITest')],
    }
  if (m('/scripts/edit'))
    return {
      context: { path, title: tx('assistantPanel.scriptEditor'), script_path: params.get('path') ?? undefined },
      suggestions: [tx('assistantPanel.explainThisScript'), tx('assistantPanel.changeItToLogIn'), tx('assistantPanel.howDoIAddThink')],
    }
  if (m('/scripts'))
    return {
      context: { path, title: tx('assistantPanel.scriptList') },
      suggestions: [tx('assistantPanel.writeATestScriptFor'), ...GENERAL],
    }
  if (m('/agents/discover'))
    return {
      context: { path, title: tx('common.findNearbyServers') },
      suggestions: [tx('nearbyDiscovery.askFind'), tx('nearbyDiscovery.askFound'), tx('nearbyDiscovery.askLayers')],
    }
  const agent = m('/agents/:id')
  if (agent)
    return {
      context: { path, title: tx('assistantPanel.agentDetails'), agent_id: agent.params.id },
      suggestions: [tx('assistantPanel.doesThisAgentsResourceUsage'), ...GENERAL.slice(0, 1)],
    }
  if (m('/agents'))
    return {
      context: { path, title: tx('common.agents') },
      suggestions: [tx('assistantPanel.checkTheStateOfMy'), tx('assistantPanel.howManyAgentsDoI')],
    }
  if (m('/glossary')) return { context: { path, title: tx('common.glossary') }, suggestions: [tx('assistantPanel.whenShouldILookAt'), ...GENERAL] }
  if (m('/settings')) return { context: { path, title: tx('common.settings') }, suggestions: GENERAL }
  return {
    context: { path, title: tx('common.testList') },
    suggestions: [tx('assistantPanel.compareTheMostRecentTest'), tx('assistantPanel.areAnyTestsRunningNow'), ...GENERAL.slice(0, 1)],
  }
}
