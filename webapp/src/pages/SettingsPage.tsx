import { PageHeading } from '../components/ui/PageHeading'
import { useAppData } from '../contexts/AppDataContext'
import { ProfileSettings } from '../components/settings/ProfileSettings'
import { PasswordSettings } from '../components/settings/PasswordSettings'
import '../styles/settings.css'

export function SettingsPage() {
  const { profile, updateProfile, status, loadError } = useAppData()

  return <div className="settings-page">
    <PageHeading title="Configuración" description="Administra tu perfil y la seguridad de tu cuenta." />
    <nav className="settings-tabs" aria-label="Secciones de configuración">
      <span aria-current="page">Perfil</span>
      <button disabled title="Disponible próximamente">Inteligencia artificial</button>
    </nav>
    {profile
      ? <ProfileSettings key={profile.id} profile={profile} onSave={updateProfile} />
      : <p role="status">{status === 'error' ? loadError : 'Cargando perfil…'}</p>}
    <PasswordSettings />
  </div>
}
