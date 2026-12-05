import { useId, useState } from 'react'
import { ChevronDown, ChevronUp, LockKeyhole } from 'lucide-react'

export function PasswordSettings() {
  const [expanded, setExpanded] = useState(false)
  const panelId = useId()

  return <section className="settings-card">
    <h2>Seguridad</h2>
    <button className="settings-disclosure" type="button" aria-expanded={expanded} aria-controls={expanded ? panelId : undefined} onClick={() => setExpanded(value => !value)}>
      <LockKeyhole size={22} aria-hidden="true" />
      <span><strong>Cambiar contraseña</strong><small>Actualiza la contraseña de tu cuenta.</small></span>
      {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
    </button>
    {expanded && <div id={panelId} className="settings-fields settings-password">
      <p className="settings-note">El cambio de contraseña estará disponible cuando se conecte el servicio correspondiente.</p>
      <label>Contraseña actual<input type="password" disabled autoComplete="current-password" /></label>
      <label>Nueva contraseña<input type="password" disabled placeholder="Mínimo 8 caracteres" autoComplete="new-password" /></label>
      <label>Confirmar nueva contraseña<input type="password" disabled autoComplete="new-password" /></label>
      <div className="settings-actions">
        <button className="settings-secondary" type="button" onClick={() => setExpanded(false)}>Cancelar</button>
        <button className="primary-button" type="button" disabled>Actualizar contraseña</button>
      </div>
    </div>}
  </section>
}
