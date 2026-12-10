import { useEffect, useId, useState } from 'react'
import { getAISettings, saveAISettings, testAIConnection, type AISettings, type AIProvider } from '../../services/aiSettingsApi'

const providers = [
  { id: 'local', name: 'TutorIA', description: 'Qwen · Modelo local', model: 'Qwen 3 1.7B' },
  { id: 'openai', name: 'OpenAI', description: 'Modelos GPT', model: 'GPT-4o mini' },
  { id: 'gemini', name: 'Google Gemini', description: 'Modelos Gemini', model: 'Gemini 2.0 Flash' },
  { id: 'anthropic', name: 'Anthropic', description: 'Modelos Claude', model: 'Claude Sonnet 4.5' },
] as const

type ProviderId = AIProvider

export function ModelSettings() {
  const [providerId, setProviderId] = useState<ProviderId>('local')
  const [saved, setSaved] = useState<AISettings | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [loading, setLoading] = useState(true)
  const [operation, setOperation] = useState<'save' | 'test' | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [reload, setReload] = useState(0)
  const groupId = useId()

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    getAISettings(controller.signal).then(settings => {
      if (controller.signal.aborted) return
      setSaved(settings)
      setProviderId(settings.provider)
    }).catch(err => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'No se pudo cargar la configuración.')
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [reload])

  const busy = loading || operation !== null
  const hasSavedKey = saved?.provider === providerId && saved.hasApiKey
  const canSubmit = !!saved && !busy && (providerId === 'local' || !!apiKey.trim() || hasSavedKey)
  const changed = saved?.provider !== providerId || !!apiKey.trim()

  function selectProvider(provider: ProviderId) {
    setProviderId(provider)
    setApiKey('')
    setError('')
    setSuccess('')
  }

  async function submit(action: 'save' | 'test') {
    if (!canSubmit || (action === 'save' && !changed)) return
    setOperation(action)
    setError('')
    setSuccess('')
    const input = {
      provider: providerId,
      ...(providerId !== 'local' && apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
    }
    try {
      if (action === 'save') {
        const settings = await saveAISettings(input)
        setSaved(settings)
        setProviderId(settings.provider)
        setApiKey('')
        setSuccess('Configuración guardada. Se aplicará a las próximas solicitudes.')
      } else {
        await testAIConnection(input)
        setSuccess(providerId === 'local' ? 'Modelo local disponible.' : 'Credenciales y acceso al modelo comprobados.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar la operación.')
    } finally {
      setOperation(null)
    }
  }
  const selected = providers.find(provider => provider.id === providerId) ?? providers[0]

  return <section className="settings-card">
    <header className="settings-model-heading">
      <h2>Modelo de inteligencia artificial</h2>
      <p className="settings-note">Selecciona el proveedor que utilizará tu tutor.</p>
    </header>

    {loading && <p className="settings-note" role="status">Cargando configuración…</p>}
    {!loading && !saved && <div className="settings-actions">
      <button className="settings-secondary" type="button" onClick={() => setReload(n => n + 1)}>Reintentar</button>
    </div>}
    <fieldset className="settings-providers" disabled={busy || !saved}>
      <legend className="settings-provider-legend">Proveedor</legend>
      {providers.map(provider => (
        <label key={provider.id} className="settings-provider" data-selected={providerId === provider.id}>
          <span className="settings-provider-info">
            <span className="settings-provider-name">
              <strong>{provider.name}</strong>
              {provider.id === 'local' && <span className="settings-provider-badge">Incluido</span>}
            </span>
            <small>{provider.description}</small>
          </span>
          <input type="radio" name={groupId} value={provider.id} checked={providerId === provider.id}
            onChange={() => selectProvider(provider.id)} />
        </label>
      ))}
    </fieldset>

    <div className="settings-fields settings-model-details">
      {providerId === 'local'
        ? <p className="settings-success">El modelo de TutorIA no requiere una API key personal.</p>
        : <>
          <label>Modelo
            <select value={selected.model} disabled>
              <option value={selected.model}>{selected.model}</option>
            </select>
          </label>
          <label>API key personal
            <input type="password" value={apiKey} maxLength={4096}
              placeholder={hasSavedKey ? 'Clave guardada · escribe para reemplazarla' : 'Introduce tu API key'}
              autoComplete="new-password" disabled={busy || !saved}
              onChange={event => { setApiKey(event.target.value); setError(''); setSuccess('') }} />
            {hasSavedKey && <small>Deja el campo vacío para conservar la clave guardada.</small>}
          </label>
        </>}
      <p className="settings-note">Si el proveedor externo falla, TutorIA utilizará el modelo local.</p>
      {providerId === 'local' && saved?.hasApiKey && <p className="settings-note">Al guardar TutorIA se eliminará la clave externa guardada.</p>}
      {error && <p className="settings-error" role="alert">{error}</p>}
      {success && <p className="settings-success" role="status">{success}</p>}
      <div className="settings-actions">
        <button className="settings-secondary" type="button" disabled={!canSubmit}
          onClick={() => void submit('test')}>{operation === 'test' ? 'Comprobando…' : 'Probar conexión'}</button>
        <button type="button" className="primary-button" disabled={!canSubmit || !changed}
          onClick={() => void submit('save')}>{operation === 'save' ? 'Guardando…' : 'Guardar configuración'}</button>
      </div>
    </div>
  </section>
}
