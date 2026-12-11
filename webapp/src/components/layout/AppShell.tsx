import { useCallback, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'

import { useTheme } from '../../contexts/ThemeContext'
import { useAppData } from '../../contexts/AppDataContext'
import { logout } from '../../services/authApi'
import { CourseInvitationPanel } from '../courses/CourseInvitationPanel'
import { ExamGenerationNotices } from '../exams/ExamGenerationNotices'
import { CourseSettingsPanel } from '../courses/CourseSettingsPanel'
import type { CourseAction } from './CourseActionsMenu'
import { CourseNavigation } from './CourseNavigation'
import { SelectedCourseNavigation } from './SelectedCourseNavigation'
import { UserMenu } from './UserMenu'
import { CourseBreadcrumb } from '../ui/CourseBreadcrumb'

type UserMenuPlacement = 'sidebar' | 'topbar'

interface CoursePanelSelection {
  courseId: string
  action: CourseAction
}

function getInitials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

export function AppShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [coursePanel, setCoursePanel] = useState<CoursePanelSelection | null>(null)
  const [openUserMenu, setOpenUserMenu] = useState<UserMenuPlacement | null>(null)

  const location = useLocation()
  const { theme, toggleTheme } = useTheme()
  const { profile, courses } = useAppData()

  const routeCourseId = location.pathname.match(/^\/cursos\/([^/]+)/)?.[1]
  const selectedCourse = courses.find((course) => course.id === routeCourseId) ?? courses[0]
  const routeSection = location.pathname.match(/^\/cursos\/[^/]+\/(.*)$/)?.[1]
  const sectionName = routeSection === 'examenes' ? 'Exámenes' : routeSection === 'materiales' ? 'Materiales' : routeSection === 'roadmap' ? 'Plan de estudio' : routeSection === 'grafo' ? 'Mapa de conceptos' : routeSection === 'progreso' ? 'Progreso' : routeSection === 'chat' ? 'Chat' : routeSection?.startsWith('examen/') ? 'Exámenes' : undefined
  const panelCourse = courses.find(
    (course) => course.id === coursePanel?.courseId,
  )

  const name = profile?.displayName ?? 'Cargando perfil…'
  const initials = getInitials(name)

  const closeUserMenu = useCallback(() => setOpenUserMenu(null), [])

  function toggleUserMenu(placement: UserMenuPlacement) {
    setOpenUserMenu((current) => current === placement ? null : placement)
  }

  function handleLogout() {
    closeUserMenu()
    void logout()
  }

  function closeSidebar() {
    setMobileOpen(false)
    closeUserMenu()
  }

  function openCoursePanel(courseId: string, action: CourseAction) {
    closeSidebar()
    setCoursePanel({ courseId, action })
  }

  function closeCoursePanel() {
    setCoursePanel(null)
  }

  return (
    <div className="app-shell">
      <aside id="primary-sidebar" className={`sidebar ${mobileOpen ? 'sidebar-open' : ''} ${sidebarCollapsed ? 'sidebar-desktop-hidden' : ''}`}>
        <Link to="/" className="brand" onClick={closeSidebar}>
          <span className="brand-mark">
            t<span>·</span>
          </span>
          <span className="brand-name">
            tutor<span>ia</span>
            <small>Aprende a tu ritmo</small>
          </span>
        </Link>

        <nav className="main-nav" aria-label="Navegación principal">
          <NavLink to="/" end onClick={closeSidebar}>
            ⌂ <span>Inicio</span>
          </NavLink>
        </nav>

        <div className="sidebar-navigation">
          <CourseNavigation
            courses={courses}
            onNavigate={closeSidebar}
            onAction={openCoursePanel}
          />
          {selectedCourse && (
            <SelectedCourseNavigation
              key={selectedCourse.id}
              course={selectedCourse}
              onNavigate={closeSidebar}
            />
          )}
        </div>

        <div className="sidebar-spacer" />

        <div className="sidebar-profile">
          <UserMenu
            placement="sidebar"
            name={name}
            initials={initials}
            email={profile?.email}
            nickname={profile?.nickname}
            role={profile?.role}
            open={openUserMenu === 'sidebar'}
            onToggle={() => toggleUserMenu('sidebar')}
            onClose={closeUserMenu}
            onLogout={handleLogout}
            onSettings={closeSidebar}
          />
        </div>
      </aside>

      {panelCourse && coursePanel?.action === 'share' && (
        <CourseInvitationPanel
          key={panelCourse.id}
          course={panelCourse}
          onClose={closeCoursePanel}
        />
      )}
      {panelCourse && coursePanel?.action === 'settings' && (
        <CourseSettingsPanel
          key={panelCourse.id}
          course={panelCourse}
          onClose={closeCoursePanel}
        />
      )}

      {mobileOpen && (
        <button
          className="mobile-scrim"
          aria-label="Cerrar menú"
          onClick={closeSidebar}
        />
      )}

      <ExamGenerationNotices />
      <main className={`main-area ${sidebarCollapsed ? 'main-area-sidebar-hidden' : ''}`}>
        <header className="topbar">
          <button
            className="sidebar-toggle"
            aria-label={sidebarCollapsed ? 'Mostrar panel lateral' : 'Ocultar panel lateral'}
            aria-expanded={!sidebarCollapsed}
            aria-controls="primary-sidebar"
            title={sidebarCollapsed ? 'Mostrar panel lateral' : 'Ocultar panel lateral'}
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
          <button
            className="mobile-menu"
            aria-label="Abrir menú"
            onClick={() => setMobileOpen((open) => !open)}
          >
            ☰
          </button>

          {selectedCourse && routeCourseId && <CourseBreadcrumb courseId={selectedCourse.id} courseName={selectedCourse.name} current={sectionName} backTo={sectionName ? `/cursos/${selectedCourse.id}` : '/'} />}
          {(!selectedCourse || !routeCourseId) && <div className="breadcrumb">Mi espacio <b>/</b> <strong>Aprendizaje</strong></div>}

          <div className="top-actions">
            <button
              className="icon-button"
              onClick={toggleTheme}
              aria-label="Cambiar tema"
              title={`Tema ${theme}`}
            >
              {theme === 'latte' ? '☾' : '☼'}
            </button>

            <UserMenu
              placement="topbar"
              name={name}
              initials={initials}
              email={profile?.email}
              nickname={profile?.nickname}
              open={openUserMenu === 'topbar'}
              onToggle={() => toggleUserMenu('topbar')}
              onClose={closeUserMenu}
              onLogout={handleLogout}
            />
          </div>
        </header>

        <div className="page-content">{children}</div>
      </main>
    </div>
  )
}
