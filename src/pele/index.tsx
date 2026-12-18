import type { MermaidPlugin } from '@pierre/words/html'
import { createMermaidPlugin } from '@pierre/words/mermaid'
import type { RenderOptions } from 'pele'
import { useEffect, useId, useRef, useState } from 'react'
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

interface PluginState {
  idPrefix: string
  options?: RenderOptions
  plugin: MermaidPlugin
}

/**
 * Draws Mermaid source as SVG with Pele, through Words' Mermaid plugin
 * (`@pierre/words/mermaid`). Pele is loaded and invoked only in an effect, so
 * server rendering stays deterministic and does not depend on canvas metrics.
 */
export function PeleRenderer({
  code,
  isIncomplete = false,
  options,
}: PeleRendererProps) {
  // Pele's default `idPrefix` is a constant, so inlining several diagrams on
  // one page would repeat their SVG ids. A per-instance prefix keeps them unique.
  const idPrefix = `pele-${useId().replace(/:/g, '_')}`
  const [html, setHtml] = useState<string | null>(null)
  // The plugin remembers the last diagram of an open fence, so it lives as
  // long as the block does.
  const plugin = useRef<PluginState | null>(null)

  useEffect(() => {
    let cancelled = false
    setHtml(null)
    import('pele')
      .then(({ render }) => {
        if (cancelled) return
        let current = plugin.current
        if (current?.idPrefix !== idPrefix || current.options !== options) {
          current = {
            idPrefix,
            options,
            plugin: createMermaidPlugin({ render }, { idPrefix, ...options }),
          }
          plugin.current = current
        }
        const next = current.plugin.render({
          code,
          language: 'mermaid',
          meta: '',
          isIncomplete,
        })
        if (!cancelled) setHtml(next)
      })
      .catch(() => {
        if (!cancelled) setHtml(null)
      })
    return () => {
      cancelled = true
    }
  }, [idPrefix, options, code, isIncomplete])

  if (html === null)
    return (
      <CodeBlock
        code={code}
        language="mermaid"
        meta=""
        isIncomplete={isIncomplete}
      />
    )
  // An open fence with no diagram yet shows nothing.
  if (html === '') return null
  return (
    <div
      // biome-ignore lint/security/noDangerouslySetInnerHtml: Pele emits sanitized SVG: no scripts or event handlers, and unsafe URL schemes are blocked (https://pele.run/security)
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
