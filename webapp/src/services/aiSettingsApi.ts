import { authorizedFetch } from './authApi'
import { responseError } from './utils'

export type AIProvider = 'local' | 'openai' | 'gemini' | 'anthropic'
export interface AISettings {
  provider: AIProvider
  model: string
  hasApiKey: boolean
  updatedAt: string | null
}

interface SettingsInput {
  provider: AIProvider
  apiKey?: string
}

const path = '/api/v1/users/me/ai-settings'

async function request<T>(url: string, fallback: string, init: RequestInit = {}): Promise<T> {
  const response = await authorizedFetch(url, { cache: 'no-store', ...init })
  if (!response.ok) throw new Error(await responseError(response, fallback))
  return ((await response.json()) as { data: T }).data
}

export function getAISettings(signal?: AbortSignal) {
  return request<AISettings>(path, 'No se pudo cargar la configuración de IA.', { signal })
}

export function saveAISettings(input: SettingsInput) {
  return request<AISettings>(path, 'No se pudo guardar la configuración de IA.', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
}

export function testAIConnection(input: SettingsInput) {
  return request<{ connected: true; provider: AIProvider; model: string }>(
    path + '/test', 'No se pudo comprobar la conexión.', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    },
  )
}
