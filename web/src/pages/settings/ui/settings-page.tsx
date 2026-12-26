import { AssistantSettingsForm } from '@/features/assistant-settings'
import { LanguageSelect } from '@/features/change-language'
import { AlertsToggle } from '@/features/run-insights'
import { EnvEditor } from '@/features/manage-env'
import { McpConnectCard } from '@/features/mcp-connect'
import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { tr, tx } from '@/shared/i18n'
import { Card } from '@/shared/ui'

export function SettingsPage() {
  const { hash } = useLocation()
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [hash])
  return (
    <main className="page page--narrow">
      <div className="page__head">
        <div>
          <h1>{tx('common.settings')}</h1>
        </div>
      </div>
      <nav className="toolbar settings-toc" aria-label={tx('settings.settingsSections')}>
        <a href="#language" className="chip">{tx('appHeader.language')}</a>
        <a href="#env" className="chip">{tx('settings.variablesAndSecrets')}</a>
        <a href="#assistant" className="chip">{tx('common.aiAssistant')}</a>
        <a href="#mcp" className="chip">{tx('common.externalAiMcp')}</a>
      </nav>
      <h2 id="language" className="section-head">{tx('appHeader.language')}</h2>
      <Card>
        <div className="toolbar">
          <LanguageSelect />
          <span className="field__hint">{tx('settings.languageHint')}</span>
        </div>
      </Card>
      <h2 id="env" data-ui="settings-variables" className="section-head">{tx('settings.variablesAndSecrets')}</h2>
      <EnvEditor />
      <h2 id="assistant" data-ui="settings-assistant" className="section-head">{tx('common.aiAssistant')}</h2>
      <AssistantSettingsForm />
      <Card title={tx('insight.alertsTitle')} sub={tx('insight.alertsHint')}>
        <AlertsToggle />
      </Card>
      <Card title={tx('settings.whatTheAiAssistantDoes')}>
        <ul className="settings-list">
          <li>{tx('settings.looksUpTestsAgentsAnd')}</li>
          <li>{tx('settings.writesScriptsForYourTarget')}</li>
          <li>{tx('settings.explainsLoadTestingTermsAnd')}</li>
          <li>{tx('settings.openItFromAnyPage')}</li>
        </ul>
      </Card>
      <Card title={tx('settings.safeguards')}>
        <ul className="settings-list">
          <li>{tx('settings.theAiCantDoAnything')}</li>
          <li>{tx('settings.theTargetAddressAndLoad')}</li>
          <li>{tx('settings.stoppingTestsAndReadingData')}</li>
          <li>{tr('settings.aLoadTestWithoutPermission', { strong: <strong>{tx('common.onlyLoadTestServersYou')}</strong> })}</li>
        </ul>
      </Card>
      <h2 id="mcp" data-ui="settings-mcp" className="section-head">{tx('common.externalAiMcp')}</h2>
      <McpConnectCard />
    </main>
  )
}
