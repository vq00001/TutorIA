import { AlertTriangle } from 'lucide-react'
import type { ModelTrace } from '../../types'

const modelLabels: Record<string, string> = {
  'chat-principal': 'Qwen (TutorIA)',
  'chat-openai': 'OpenAI',
  'chat-gemini': 'Gemini',
  'chat-anthropic': 'Claude',
}

function label(model: string) {
  return modelLabels[model] ?? model
}

export function ModelFallbackNotice({ trace }: { trace?: ModelTrace[] }) {
  const fallback = trace?.filter(item => item.fallbackUsed) ?? []
  if (!fallback.length) return null
  const providers = [...new Set(fallback.map(item => label(item.requestedModel)))].join(', ')
  const models = [...new Set(fallback.map(item => label(item.effectiveModel)))].join(', ')
  return <p className="model-fallback-notice" role="status">
    <AlertTriangle size={14} aria-hidden="true" />
    <span>Se utilizó {models} en lugar de {providers}. Tu preferencia de IA no ha cambiado.</span>
  </p>
}
