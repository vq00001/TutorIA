import { useCallback, useState, type ReactNode } from 'react'
import { BookOpen, FileText, GraduationCap, Map, MessageCircle, Network, Plus } from 'lucide-react'
import { Link, NavLink, useLocation } from 'react-router-dom'

import { useTheme } from '../../contexts/ThemeContext'
import { useAppData } from '../../contexts/AppDataContext'
import { logout } from '../../services/authApi'
import { UserMenu } from './UserMenu'

export function AppShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [openUserMenu, setOpenUserMenu] = useState<'sidebar' | 'topbar' | null>(null)
  const closeUserMenu = useCallback(() => setOpenUserMenu(null), [])
  const toggleUserMenu = (placement: 'sidebar' | 'topbar') => {
    setOpenUserMenu((current) => current === placement ? null : placement)
  }
  const handleLogout = () => {
    closeUserMenu()
    void logout()
  }
  const location = useLocation()

  const { theme, toggleTheme } = useTheme()
  const { profile, courses, messagesByCourse } = useAppData()
  const MAX_CHAT_HISTORY_ITEMS = 8
  const routeCourseId = location.pathname.match(/^\/cursos\/([^/]+)/)?.[1]
  const selectedCourse = courses.find((course) => course.id === routeCourseId) ?? courses[0]

  const name = profile?.displayName ?? 'Cargando perfil…'

  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()

  const close = () => {
    setMobileOpen(false)
    closeUserMenu()
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
        <Link to="/" className="brand" onClick={close}>
          <span className="brand-mark">
            t<span>·</span>
          </span>

          <span className="brand-name">
            tutor<span>ia</span>
            <small>Aprende a tu ritmo</small>
          </span>
        </Link>

        <nav className="main-nav" aria-label="Navegación principal">
          <NavLink to="/" end onClick={close}>
            ⌂ <span>Inicio</span>
          </NavLink>

        </nav>

        <div className="sidebar-navigation">
          <div className="side-label courses-label">
            Mis cursos

            <NavLink to="/cursos/crear" onClick={close}>
              <Plus size={16} strokeWidth={2} />
            </NavLink>
          </div>

          <nav className="course-nav" aria-label="Mis cursos" tabIndex={0}>
            {courses.map((course) => (
              <NavLink
                to={`/cursos/${course.id}`}
                key={course.id}
                onClick={close}
              >
                <i className={`course-dot ${course.color}-dot`} />
                <span className="course-nav-name" title={course.name}>{course.name}</span>
              </NavLink>
            ))}
          </nav>

          {selectedCourse && <section className="selected-course-nav" aria-label={`Secciones de ${selectedCourse.name}`}>
            <div className="selected-course-heading"><i className={`course-dot ${selectedCourse.color}-dot`} /><span>{selectedCourse.name}</span></div>
            <NavLink to={`/cursos/${selectedCourse.id}`} end onClick={close}><GraduationCap size={15} />Resumen</NavLink>
            <NavLink to={`/cursos/${selectedCourse.id}/chat`} onClick={close}><MessageCircle size={15} />Chat</NavLink>
            <NavLink to={`/cursos/${selectedCourse.id}/materiales`} onClick={close}><FileText size={15} />Materiales</NavLink>
            <NavLink to={`/cursos/${selectedCourse.id}/roadmap`} onClick={close}><Map size={15} />Ruta de estudio</NavLink>
            <NavLink to={`/cursos/${selectedCourse.id}/grafo`} onClick={close}><Network size={15} />Grafo de conceptos</NavLink>
            {[...new Set((messagesByCourse[selectedCourse.id] ?? []).map((message) => message.conversationId).filter((id): id is string => Boolean(id)))].slice(-MAX_CHAT_HISTORY_ITEMS).reverse().map((conversationId, index) => {
              const firstUserMessage = messagesByCourse[selectedCourse.id]?.find((message) => message.conversationId === conversationId && message.role === 'user')
              const title = firstUserMessage?.parts.find((part) => part.type === 'markdown')?.content.slice(0, 28) || `Conversación ${index + 1}`
              return <div className="chat-tree" key={conversationId}><span className="chat-tree-branch">└</span><NavLink to={`/cursos/${selectedCourse.id}/chat?conversation=${encodeURIComponent(conversationId)}`} onClick={close}><BookOpen size={13} />{title}</NavLink></div>
            })}
          </section>}
        </div>

        <div className="sidebar-spacer" />

        <div className="sidebar-profile">
          <UserMenu placement="sidebar" name={name} initials={initials} email={profile?.email} nickname={profile?.nickname} role={profile?.role}
            open={openUserMenu === 'sidebar'} onToggle={() => toggleUserMenu('sidebar')}
            onClose={closeUserMenu} onLogout={handleLogout} onSettings={close} />
        </div>
      </aside>

      {mobileOpen && (
        <button
          className="mobile-scrim"
          aria-label="Cerrar menú"
          onClick={close}
        />
      )}

      <main className="main-area">
        <header className="topbar">
          <button
            className="mobile-menu"
            aria-label="Abrir menú"
            onClick={() => setMobileOpen((open) => !open)}
          >
            ☰
          </button>

          <div className="breadcrumb">
            Mi espacio <b>/</b> <strong>Aprendizaje</strong>
          </div>

          <div className="top-actions">
            <button
              className="icon-button"
              onClick={toggleTheme}
              aria-label="Cambiar tema"
              title={`Tema ${theme}`}
            >
              {theme === 'latte' ? '☾' : '☼'}
            </button>

            <UserMenu placement="topbar" name={name} initials={initials} email={profile?.email} nickname={profile?.nickname}
              open={openUserMenu === 'topbar'} onToggle={() => toggleUserMenu('topbar')}
              onClose={closeUserMenu} onLogout={handleLogout} />
          </div>
        </header>

        <div className="page-content">
          {children}
        </div>
      </main>
    </div>
  )
}
