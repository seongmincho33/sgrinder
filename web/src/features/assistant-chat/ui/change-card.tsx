import { useState } from 'react'
import { undoChange, useUndoState, type SetResult } from '@/shared/screen'
import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'

/** Values the AI changed on the screen, with undo */
export function ChangeCard({ result }: { result: SetResult }) {
  const state = useUndoState(result.change_id ?? '')
  const [kept, setKept] = useState(0)
  const undo = () => void undoChange(result.change_id!).then((r) => setKept(r.kept.length))
  return (
    <div className="change-card">
      <dl>
        {result.changed.map((c) => (
          <div key={c.id}>
            <dt>{c.label}</dt>
            <dd>
              {c.lines ? (
                <strong>{tx('screen.lines', c.lines)}</strong>
              ) : (
                <>
                  {c.before === '' ? tx('screen.empty') : <s>{show(c.before)}</s>} → <strong>{show(c.after)}</strong>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {state === 'available' && (
        <Button size="sm" onClick={undo}>{tx('screen.undo')}</Button>
      )}
      {state === 'undone' && <span className="change-card__note">{kept ? tx('screen.undoneKept', { n: kept }) : tx('screen.undone')}</span>}
    </div>
  )
}

const show = (v: string) => (v === '' ? tx('screen.empty') : v === 'true' ? tx('screen.on') : v === 'false' ? tx('screen.off') : v)
