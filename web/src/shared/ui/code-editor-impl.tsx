import { useEffect, useLayoutEffect, useRef } from 'react'
import { EditorView, basicSetup } from 'codemirror'
import { EditorState } from '@codemirror/state'
import { StreamLanguage } from '@codemirror/language'
import { lua } from '@codemirror/legacy-modes/mode/lua'
import { oneDark } from '@codemirror/theme-one-dark'
import { keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'

export interface CodeEditorProps {
  value: string
  onChange(v: string): void
  height?: number | string
  readOnly?: boolean
  /** Ctrl/Cmd+Enter */
  onSubmit?(): void
}

/** Lua 문법 강조가 있는 CodeMirror 6 편집기. */
export function CodeEditor({ value, onChange, height = 420, readOnly, onSubmit }: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const cb = useRef({ onChange, onSubmit })
  useLayoutEffect(() => {
    cb.current = { onChange, onSubmit }
  })

  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)').matches
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          StreamLanguage.define(lua),
          keymap.of([
            indentWithTab,
            { key: 'Mod-Enter', run: () => (cb.current.onSubmit?.(), true) },
          ]),
          EditorState.readOnly.of(!!readOnly),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cb.current.onChange(u.state.doc.toString())
          }),
          EditorView.theme({ '&': { height: '100%' } }),
          ...(dark ? [oneDark] : []),
        ],
      }),
    })
    view.current = v
    return () => v.destroy()
    // 편집기는 한 번만 만들고, 외부 값 변경은 아래 effect 에서 반영
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly])

  useEffect(() => {
    const v = view.current
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } })
    }
  }, [value])

  return <div ref={host} className="code-editor" style={{ height }} />
}
