import { useState } from 'react'
import { PageHeading } from '../components/ui/PageHeading'
import { useAppData } from '../contexts/AppDataContext'
import { ProfileSettings } from '../components/settings/ProfileSettings'
import { PasswordSettings } from '../components/settings/PasswordSettings'
import { ModelSettings } from '../components/settings/ModelSettings'
import '../styles/settings.css'

export function SettingsPage() {
  const { profile, updateProfile, status, loadError } = useAppData()
  const [section, setSection] = useState<'profile' | 'ai'>('profile')

  return <div className="settings-page">
    <PageHeading title="Configuración" description="Administra tu perfil, la seguridad de tu cuenta y tus preferencias de inteligencia artificial." />
    <nav className="settings-tabs" aria-label="Secciones de configuración">
      <button type="button" aria-current={section === 'profile' ? 'page' : undefined} onClick={() => setSection('profile')}>Perfil</button>
      <button type="button" aria-current={section === 'ai' ? 'page' : undefined} onClick={() => setSection('ai')}>Inteligencia artificial</button>
    </nav>
    {section === 'profile' ? <>
    {profile
      ? <ProfileSettings key={profile.id} profile={profile} onSave={updateProfile} />
      : <p role="status">{status === 'error' ? loadError : 'Cargando perfil…'}</p>}
    <PasswordSettings />
    </> : <ModelSettings />}
  </div>
}
