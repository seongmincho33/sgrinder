import { useEffect, useLayoutEffect, useRef } from 'react'
import { EditorView, basicSetup } from 'codemirror'
import { EditorState } from '@codemirror/state'
import { StreamLanguage } from '@codemirror/language'
import { lua } from '@codemirror/legacy-modes/mode/lua'
import { oneDark } from '@codemirror/theme-one-dark'
import { keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'
import { registerEditor } from '@/shared/screen'

export interface CodeEditorProps {
  value: string
  onChange(v: string): void
  height?: number | string
  readOnly?: boolean
  /** Ctrl/Cmd+Enter */
  onSubmit?(): void
  /** Select this line (from 1) and scroll it to the middle on first open (to jump to an error) */
  line?: number
  /** Name the AI assistant uses to point at it and edit it (shared/screen) */
  'data-ui'?: string
  'aria-label'?: string
}

/** CodeMirror 6 editor with Lua syntax highlighting. */
export function CodeEditor({ value, onChange, height = 420, readOnly, onSubmit, line, ...ui }: CodeEditorProps) {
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
    registerEditor(host.current!, {
      get: () => v.state.doc.toString(),
      set: (text) => v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } }),
      readOnly: !!readOnly,
    })
    if (line && line > 0) {
      const l = v.state.doc.line(Math.min(line, v.state.doc.lines))
      v.dispatch({ selection: { anchor: l.from, head: l.to }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) })
      v.focus()
    }
    return () => v.destroy()
    // Create the editor only once; the effect below applies outside changes to the value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly])

  useEffect(() => {
    const v = view.current
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } })
    }
  }, [value])

  return <div ref={host} className="code-editor" style={{ height }} {...ui} />
}
