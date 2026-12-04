import { useId, useState } from 'react'

const providers = [
  { id: 'local', name: 'TutorIA', description: 'Qwen · Modelo local', model: 'Qwen 3 1.7B' },
  { id: 'openai', name: 'OpenAI', description: 'Modelos GPT', model: 'GPT-4o mini' },
  { id: 'gemini', name: 'Google Gemini', description: 'Modelos Gemini', model: 'Gemini 2.0 Flash' },
  { id: 'anthropic', name: 'Anthropic', description: 'Modelos Claude', model: 'Claude Sonnet 4.5' },
] as const

type ProviderId = typeof providers[number]['id']

export function ModelSettings() {
  const [providerId, setProviderId] = useState<ProviderId>('local')
  const groupId = useId()
  const selected = providers.find(provider => provider.id === providerId) ?? providers[0]

  return <section className="settings-card">
    <header className="settings-model-heading">
      <h2>Modelo de inteligencia artificial</h2>
      <p className="settings-note">Selecciona el proveedor que utilizará tu tutor.</p>
    </header>

    <fieldset className="settings-providers">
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
            onChange={() => setProviderId(provider.id)} />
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
            <input type="password" placeholder="Introduce tu API key" autoComplete="off" disabled />
          </label>
          <div className="settings-actions settings-connection">
            <button className="settings-secondary" type="button" disabled>Probar conexión</button>
          </div>
        </>}
      <p className="settings-note" role="status">Vista previa de la configuración. El guardado de preferencias y credenciales personales aún no está disponible.</p>
      <div className="settings-actions">
        <button type="button" className="primary-button" disabled>Guardar configuración</button>
      </div>
    </div>
  </section>
}
