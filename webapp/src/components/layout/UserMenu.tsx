import { useEffect, useId, useRef } from 'react'
import { Link } from 'react-router-dom'
import { ChevronUp, LogOut, Settings } from 'lucide-react'

interface UserMenuProps {
  placement: 'sidebar' | 'topbar'
  name: string
  initials: string
  email?: string
  nickname?: string
  role?: string
  open: boolean
  onToggle: () => void
  onClose: () => void
  onLogout: () => void
  onSettings?: () => void
}

export function UserMenu({ placement, name, initials, email, nickname, role, open, onToggle, onClose, onLogout, onSettings }: UserMenuProps) {
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return

    const handleOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) onClose()
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
        trigger.current?.focus()
      }
    }

    document.addEventListener('pointerdown', handleOutside)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('pointerdown', handleOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [open, onClose])

  return (
    <div ref={root} className={`user-menu user-menu--${placement}`}>
      <button
        ref={trigger}
        type="button"
        className="user-menu-trigger"
        aria-label="Menú de usuario"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={onToggle}
      >
        <span className="avatar" aria-hidden="true">{initials || '·'}</span>
        {placement === 'sidebar' && (
          <>
            <span className="user-menu-identity">
              <strong>{name}</strong>
              <small>{role}</small>
            </span>
            <ChevronUp className="user-menu-chevron" size={15} aria-hidden="true" />
          </>
        )}
      </button>
      {open && (
        <div id={panelId} className="user-menu-panel">
          <div className="user-menu-heading">
            <span>Mi cuenta</span>
            <div className="user-menu-account">
              <span className="avatar" aria-hidden="true">{initials || '·'}</span>
              <div className="user-menu-account-details">
                <strong>{name}</strong>
                {nickname && <span>@{nickname}</span>}
                {email && <span>{email}</span>}
              </div>
            </div>
          </div>
          <Link to="/configuracion" className="user-menu-item" onClick={onSettings ?? onClose}>
            <Settings size={16} aria-hidden="true" />
            <span>Configuración</span>
          </Link>
          <button type="button" className="user-menu-item" onClick={onLogout}>
            <LogOut size={16} aria-hidden="true" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      )}
    </div>
  )
}
