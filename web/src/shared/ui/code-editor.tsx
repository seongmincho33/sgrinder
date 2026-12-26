import { lazy, Suspense } from 'react'
import type { CodeEditorProps } from './code-editor-impl'

// CodeMirror (about 130 KB gzipped) is downloaded only when an editor is first shown.
const Impl = lazy(() => import('./code-editor-impl').then((m) => ({ default: m.CodeEditor })))

export function CodeEditor(props: CodeEditorProps) {
  return (
    <Suspense fallback={<div className="code-editor" style={{ height: props.height ?? 420 }} />}>
      <Impl {...props} />
    </Suspense>
  )
}
