import { useState } from 'react'
import { serverText, tr, tx } from '@/shared/i18n'
import { API_MODE } from '@/shared/config'
import type { AssistantSettings } from '@/shared/api'
import { Alert, Button, Card, Field, Labeled } from '@/shared/ui'
import { useAssistantSettings, useDeleteAssistantKey, useSaveAssistantSettings } from '../model/queries'

/** Form for the Claude API key and model. The key is stored encrypted on the controller and never shown again. */
export function AssistantSettingsForm() {
  const settings = useAssistantSettings()
  const save = useSaveAssistantSettings()
  const remove = useDeleteAssistantKey()
  const [key, setKey] = useState('')
  const [notice, setNotice] = useState<{ tone?: 'good' | 'critical'; text: string } | null>(null)

  if (API_MODE === 'mock') {
    return (
      <Alert>{tr('assistantSettings.youreRunningOnMockData', { code: <code>sgrinder serve</code>, code2: <code>npm run dev:engine</code> })}</Alert>
    )
  }
  if (settings.isPending) return <Card title={tx('assistantSettings.claudeApiKey')}>{tx('common.loading')}</Card>
  if (settings.isError) return <Alert tone="critical">{tx('assistantSettings.couldntLoadSettings', { message: settings.error.message })}</Alert>
  const s = settings.data

  const saveKey = () => {
    setNotice(null)
    save.mutate(
      { api_key: key.trim() },
      {
        onSuccess: (r) => {
          setKey('')
          setNotice(r.warning ? { text: serverText(r.warning) } : { tone: 'good', text: tx('assistantSettings.keyVerifiedAndSaved') })
        },
        onError: (e) => setNotice({ tone: 'critical', text: e.message }),
      },
    )
  }

  return (
    <>
      <Card
        title={tx('assistantSettings.claudeApiKey')}
        sub={
          s.configured ? (
            <>{tr('assistantSettings.savedCode', { code: <code>sk-ant-…{s.key_hint?.replace('…', '')}</code> })}</>
          ) : (
            tx('assistantSettings.notSet')
          )
        }
      >
        <form
          className="assistant-settings__key"
          onSubmit={(e) => {
            e.preventDefault()
            if (key.trim()) saveKey()
          }}
        >
          <Field
            label={s.configured ? tx('assistantSettings.replaceWithANewKey') : tx('assistantSettings.apiKey')}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="sk-ant-api03-…"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            hint={tx('assistantSettings.createOneInClaudeConsole')}
            suffix={
              <Button variant="primary" type="submit" disabled={!key.trim() || save.isPending}>
                {save.isPending ? tx('assistantSettings.checking') : tx('assistantSettings.verifyAndSave')}
              </Button>
            }
          />
        </form>
        {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
        <ul className="assistant-settings__notes">
          <li>{tx('assistantSettings.theKeyIsStoredEncrypted')}</li>
          <li>{tx('assistantSettings.theControllerNotYourBrowser')}</li>
          {!s.persisted && (
            <li>{tr('assistantSettings.theControllerIsRunningWithout', { code: <code>--data-dir</code> })}</li>
          )}
          <li>{tx('assistantSettings.theControllerHasNoSign')}</li>
        </ul>
        {s.configured && (
          <div>
            <Button
              variant="danger"
              size="sm"
              disabled={remove.isPending}
              onClick={() => remove.mutate(undefined, { onSuccess: () => setNotice({ text: tx('assistantSettings.keyDeleted') }) })}
            >{tx('assistantSettings.deleteKey')}</Button>
          </div>
        )}
      </Card>

      <ModelCard settings={s} />
    </>
  )
}

const CUSTOM = '__custom__'

/** Pick from the list or type a model ID. The controller asks the Claude API whether an ID outside the list exists. */
function ModelCard({ settings: s }: { settings: AssistantSettings }) {
  const save = useSaveAssistantSettings()
  const listed = s.models.some((m) => m.id === s.model)
  const [custom, setCustom] = useState(!listed)
  const [id, setId] = useState(listed ? '' : s.model)
  const typed = id.trim()

  return (
    <Card title={tx('assistantSettings.model')} sub={<>{tr('assistantSettings.currentModel', { code: <code>{s.model}</code> })}</>}>
      <Labeled label={tx('assistantSettings.claudeModel')}>
        <select
          className="input"
          value={custom ? CUSTOM : s.model}
          disabled={save.isPending}
          onChange={(e) => {
            save.reset()
            if (e.target.value === CUSTOM) {
              setCustom(true)
              return
            }
            setCustom(false)
            save.mutate({ model: e.target.value })
          }}
        >
          {!listed && !custom && <option value={s.model}>{s.model}</option>}
          {s.models.map((m) => (
            <option key={m.id} value={m.id}>
              {serverText(m.label)}
            </option>
          ))}
          <option value={CUSTOM}>{tx('assistantSettings.enterAnId')}</option>
        </select>
      </Labeled>
      {custom && (
        <form
          className="assistant-settings__model"
          onSubmit={(e) => {
            e.preventDefault()
            if (typed && typed !== s.model) save.mutate({ model: typed })
          }}
        >
          <Field
            label={tx('assistantSettings.modelId')}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="claude-opus-5-6"
            value={id}
            onChange={(e) => {
              save.reset()
              setId(e.target.value)
            }}
            hint={tx('assistantSettings.enterTheExactClaudeApi')}
            suffix={
              <Button variant="primary" type="submit" disabled={!typed || typed === s.model || save.isPending}>
                {save.isPending ? tx('assistantSettings.checking') : tx('common.save')}
              </Button>
            }
          />
        </form>
      )}
      {save.isError && <Alert tone="critical">{save.error.message}</Alert>}
      {save.isSuccess && (
        <Alert tone={save.data.warning ? 'warning' : 'good'}>
          {save.data.warning ? serverText(save.data.warning) : tx('assistantSettings.willBeUsedFromThe', { model: save.data.settings.model })}
        </Alert>
      )}
    </Card>
  )
}
