import { createMermaidPlugin } from '@pierre/words/mermaid'
import type { RenderOptions } from 'pele'
import { useId, useMemo, useSyncExternalStore } from 'react'
import { CodeBlock } from '../code-block.js'

export type { RenderOptions as PeleOptions } from 'pele'

export interface PeleRendererProps {
  /** Mermaid diagram source. */
  code: string
  /**
   * The fence is still streaming. The diagram then grows with each complete
   * line, and a line that does not parse keeps the last diagram. Defaults to
   * `false`: source that does not parse shows as code.
   */
  isIncomplete?: boolean
  /** Options passed to Pele's `render()`. */
  options?: RenderOptions
}

type Pele = typeof import('pele')

/** Pele once it has loaded, or `null` if it could not. */
let pele: Pele | null | undefined
const waiting = new Set<() => void>()

function subscribe(changed: () => void): () => void {
  waiting.add(changed)
  if (pele === undefined)
    import('pele')
      .catch(() => null)
      .then((loaded) => {
        pele = loaded
        for (const changed of waiting) changed()
      })
  return () => waiting.delete(changed)
}

/**
 * Draws Mermaid source as SVG with Pele, through Words' Mermaid plugin
 * (`@pierre/words/mermaid`). Pele loads with the first diagram on the client,
 * so server rendering stays deterministic and does not depend on canvas
 * metrics; from then on each change draws in the render it comes in, and the
 * source never flashes between two diagrams.
 */
export function PeleRenderer({
  code,
  isIncomplete = false,
  options,
}: PeleRendererProps) {
  // Pele's default `idPrefix` is a constant, so inlining several diagrams on
  // one page would repeat their SVG ids. A per-instance prefix keeps them unique.
  const idPrefix = `pele-${useId().replace(/:/g, '_')}`
  const loaded = useSyncExternalStore(
    subscribe,
    () => pele,
    () => undefined,
  )
  // The plugin remembers the last diagram of an open fence, so it lives as
  // long as the block does.
  const plugin = useMemo(
    () =>
      loaded &&
      createMermaidPlugin({ render: loaded.render }, { idPrefix, ...options }),
    [loaded, idPrefix, options],
  )
  const html = useMemo(
    () =>
      plugin?.render({ code, language: 'mermaid', meta: '', isIncomplete }) ??
      null,
    [plugin, code, isIncomplete],
  )

  // An open fence with no diagram yet shows nothing.
  if (html === '' || (html === null && isIncomplete && loaded !== null))
    return null
  if (html === null)
    return (
      <CodeBlock
        code={code}
        language="mermaid"
        meta=""
        isIncomplete={isIncomplete}
      />
    )
  return (
    <div
      // biome-ignore lint/security/noDangerouslySetInnerHtml: Pele emits sanitized SVG: no scripts or event handlers, and unsafe URL schemes are blocked (https://pele.run/security)
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
