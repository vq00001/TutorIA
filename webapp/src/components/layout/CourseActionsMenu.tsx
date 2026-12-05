import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Settings, Users } from 'lucide-react'

export type CourseAction = 'share' | 'settings'

interface Props {
  courseName: string
  anchor: HTMLButtonElement
  onClose: () => void
  onAction: (action: CourseAction) => void
}

const MENU_WIDTH = 184
const MENU_HEIGHT = 92
const VIEWPORT_MARGIN = 8

function getMenuPosition(anchor: HTMLButtonElement) {
  const bounds = anchor.getBoundingClientRect()
  const left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(bounds.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - VIEWPORT_MARGIN),
  )
  const fitsBelow = bounds.bottom + MENU_HEIGHT + VIEWPORT_MARGIN < window.innerHeight
  const top = fitsBelow
    ? bounds.bottom + 4
    : Math.max(VIEWPORT_MARGIN, bounds.top - MENU_HEIGHT)

  return { left, top }
}

export function CourseActionsMenu({ courseName, anchor, onClose, onAction }: Props) {
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    menuRef.current?.querySelector('button')?.focus({ preventScroll: true })

    function handleOutsideClick(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node)) return
      if (menuRef.current?.contains(target) || anchor.contains(target)) return
      onClose()
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      onClose()
      anchor.focus()
    }

    document.addEventListener('pointerdown', handleOutsideClick)
    document.addEventListener('keydown', handleEscape)
    window.addEventListener('resize', onClose)
    window.addEventListener('scroll', onClose, true)

    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick)
      document.removeEventListener('keydown', handleEscape)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('scroll', onClose, true)
    }
  }, [anchor, onClose])

  return createPortal(
    <div
      ref={menuRef}
      className="course-nav-menu"
      aria-label={`Opciones de ${courseName}`}
      style={getMenuPosition(anchor)}
    >
      <button type="button" onClick={() => onAction('share')}>
        <Users size={15} />
        Compartir curso
      </button>
      <button type="button" onClick={() => onAction('settings')}>
        <Settings size={15} />
        Configuración
      </button>
    </div>,
    document.body,
  )
}
