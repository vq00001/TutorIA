import { lazy, Suspense, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, Check, Copy } from 'lucide-react'
import type { ChatMessage } from '../../types'
import { MarkdownContent } from './MarkdownContent'
import { ModelFallbackNotice } from '../ui/ModelFallbackNotice'

const ChartCard = lazy(() =>
  import('./ChartCard').then((module) => ({
    default: module.ChartCard,
  })),
)


export function MessageRenderer({
  message,
}: {
  message: ChatMessage
}) {
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyMessage = async () => {
    const content = message.parts
      .filter((part): part is Extract<typeof part, { type: 'markdown' }> => part.type === 'markdown')
      .map((part) => part.content)
      .join('\n\n')
    try {
      await navigator.clipboard.writeText(content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className={`message-content${message.isError ? ' message-error' : ''}`}>
      {message.parts.map((part, index) =>
        part.type === 'markdown' ? (
          <MarkdownContent
            key={index}
            content={part.content}
          />
        ) : (
          <Suspense
            key={index}
            fallback={
              <div className="graph-loading">
                Preparando gráfico…
              </div>
            }
          >
            <ChartCard chart={part.chart} />
          </Suspense>
        ),
      )}

      {message.role === 'assistant' && <ModelFallbackNotice trace={message.modelTrace} />}

      {message.sourceDocuments && message.sourceDocuments.length > 0 && (
        <div className="message-sources">
          <button type="button" className="message-action" aria-label="Ver referencias" aria-expanded={sourcesOpen} onClick={() => setSourcesOpen((open) => !open)}>
            <BookOpen size={14} /> Referencias ({message.sourceDocuments.length})
          </button>
          {sourcesOpen && createPortal(<div className="message-sources-backdrop" onMouseDown={() => setSourcesOpen(false)}>
            <div className="message-sources-popup" role="dialog" aria-modal="true" aria-label="Referencias utilizadas" onMouseDown={(event) => event.stopPropagation()}>
              <ul>
                {message.sourceDocuments.map((source) => (
                  <li key={`${source.documentId}-${source.section ?? ''}`}>
                    <strong>{source.name}</strong>
                    {source.section && <span> · {source.section}</span>}
                    {source.snippet && <blockquote>{source.snippet}</blockquote>}
                  </li>
                ))}
              </ul>
            </div>
          </div>, document.body)}
        </div>
      )}

      {message.role === 'assistant' && !message.awaitingResponse && !message.isError && (
        <button type="button" className="message-action message-copy-button" onClick={() => void copyMessage()} aria-label={copied ? 'Copiado' : 'Copiar respuesta'} title={copied ? 'Copiado' : 'Copiar respuesta'}>
          {copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'Copiado' : 'Copiar'}
        </button>
      )}

      {(message.processingAttachments || message.awaitingResponse) && (
        <div className="response-placeholder" role="status">
          {message.processingAttachments
            ? 'Procesando adjuntos…'
            : 'El tutor está escribiendo'}
          <span className="typing-dots"></span>
        </div>
      )}
    </div>
  )
}
