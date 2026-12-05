import { useState, type FormEvent } from 'react'
import type { StudentProfile } from '../../types'

export function ProfileSettings({ profile, onSave }: { profile: StudentProfile; onSave: (name: string) => Promise<void> }) {
  const [name, setName] = useState(profile.displayName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const initials = profile.displayName.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    setError('')
    setSuccess(false)
    try {
      await onSave(name.trim())
      setName(name.trim())
      setSuccess(true)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'No se pudo guardar el perfil.')
    } finally {
      setSaving(false)
    }
  }

  return <form className="settings-card" onSubmit={save}>
    <h2>Información personal</h2>
    <div className="settings-photo">
      <span className="avatar settings-avatar">{initials}</span>
      <div>
        <strong>Foto de perfil</strong>
        <button type="button" className="settings-secondary" disabled>Cambiar fotografía</button>
        <small>Próximamente · JPG o PNG</small>
      </div>
    </div>
    <div className="settings-fields">
      <label>Nombre visible
        <input value={name} maxLength={100} required disabled={saving} onChange={event => { setName(event.target.value); setSuccess(false) }} autoComplete="name" />
      </label>
      <label>Nombre de usuario
        <input value={profile.nickname} readOnly autoComplete="username" />
        <small>La edición del nombre de usuario aún no está disponible.</small>
      </label>
      <label>Correo electrónico
        <input type="email" value={profile.email} readOnly autoComplete="email" />
      </label>
    </div>
    {error && <p className="settings-error" role="alert">{error}</p>}
    {success && <p className="settings-success" role="status">Cambios guardados.</p>}
    <div className="settings-actions">
      <button className="primary-button" disabled={saving || !name.trim() || name.trim() === profile.displayName}>{saving ? 'Guardando…' : 'Guardar cambios'}</button>
    </div>
  </form>
}
