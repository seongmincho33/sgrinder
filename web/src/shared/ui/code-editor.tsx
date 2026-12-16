import { lazy, Suspense } from 'react'
import type { CodeEditorProps } from './code-editor-impl'

// CodeMirror(약 130KB gzip)는 편집기가 처음 보일 때만 내려받습니다.
const Impl = lazy(() => import('./code-editor-impl').then((m) => ({ default: m.CodeEditor })))

export function CodeEditor(props: CodeEditorProps) {
  return (
    <Suspense fallback={<div className="code-editor" style={{ height: props.height ?? 420 }} />}>
      <Impl {...props} />
    </Suspense>
  )
}
