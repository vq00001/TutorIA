import { useCallback, useState, type ReactNode } from 'react'
import {
  BookOpen,
  ChevronRight,
  FileText,
  GraduationCap,
  Map,
  MessageCircle,
  Plus,
} from 'lucide-react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { ExamIcon } from '../../styles/icons'

import { useTheme } from '../../contexts/ThemeContext'
import { useAppData } from '../../contexts/AppDataContext'
import { logout } from '../../services/authApi'
import { CHAT_HISTORY_LIMIT, startStudySession } from '../../services/databaseApi'
import { getStudyConversationIds } from '../../services/studyConversations'
import { UserMenu } from './UserMenu'
import { CourseBreadcrumb } from '../ui/CourseBreadcrumb'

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
  const navigate = useNavigate()

  const { theme, toggleTheme } = useTheme()
  const { profile, courses, graphsByCourse, conversationsByCourse, createConversation } = useAppData()
  const [chatCreateError, setChatCreateError] = useState('')
  const [coursesExpanded, setCoursesExpanded] = useState(false)
  const [chatsExpanded, setChatsExpanded] = useState(false)
  const [sessionsExpanded, setSessionsExpanded] = useState(false)
  const routeCourseId = location.pathname.match(/^\/cursos\/([^/]+)/)?.[1]
  const activeConversationId = new URLSearchParams(location.search).get('conversation')
  const selectedCourse = courses.find((course) => course.id === routeCourseId) ?? courses[0]
  const routeSection = location.pathname.match(/^\/cursos\/[^/]+\/(.*)$/)?.[1]
  const sectionName = routeSection === 'examenes' ? 'Exámenes' : routeSection === 'materiales' ? 'Materiales' : routeSection === 'roadmap' ? 'Plan de estudio' : routeSection === 'grafo' ? 'Mapa de conceptos' : routeSection === 'chat' ? 'Chat' : routeSection?.startsWith('examen/') ? 'Exámenes' : undefined
  const roadmapClasses = selectedCourse
    ? (graphsByCourse[selectedCourse.id]?.nodes ?? []).map((item, index) => {
      const [key, attributes] = Array.isArray(item) ? item : [item.key, item.attributes]
      const details = attributes ?? {}
      return {
        key: String(key),
        title: String(details.label ?? details.name ?? details.title ?? key),
        number: index + 1,
      }
    })
    : []
  const recentCourses = [...courses].sort(
    (a, b) => Date.parse(b.lastActivity) - Date.parse(a.lastActivity),
  )
  const visibleCourses = coursesExpanded ? recentCourses : recentCourses.slice(0, 3)
  const studyConversationIds = selectedCourse ? getStudyConversationIds(selectedCourse.id) : new Set<string>()
  const recentChats = selectedCourse
    ? (conversationsByCourse[selectedCourse.id] ?? [])
      .filter((conversation) => !studyConversationIds.has(conversation.id))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, CHAT_HISTORY_LIMIT)
    : []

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

  async function startNewChat() {
    if (!selectedCourse) return
    setChatCreateError('')
    try {
      const conversation = await createConversation(selectedCourse.id)
      navigate(`/cursos/${selectedCourse.id}/chat?conversation=${encodeURIComponent(conversation.id)}`)
      close()
    } catch (error) {
      setChatCreateError(error instanceof Error ? error.message : 'No se pudo iniciar un chat nuevo.')
    }
  }

  async function startStudyClass(title: string) {
    if (!selectedCourse) return
    setChatCreateError('')
    try {
      const session = await startStudySession(selectedCourse.id)
      localStorage.setItem(`tutoria-study-topic:${selectedCourse.id}:${session.id}`, title)
      navigate(`/cursos/${selectedCourse.id}/chat?lesson=${encodeURIComponent(title)}&studySession=${session.id}`)
      close()
    } catch (error) {
      setChatCreateError(error instanceof Error ? error.message : 'No se pudo iniciar la clase.')
    }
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

        <div className="side-label courses-label">
          Mis cursos

          <NavLink to="/cursos/crear" onClick={close}>
            <Plus className="create-courses-btn" size={16} strokeWidth={2} />
          </NavLink>
        </div>

        <nav className="course-nav">
          {visibleCourses.map((course) => (
            <NavLink
              to={`/cursos/${course.id}`}
              key={course.id}
              onClick={close}
            >
              <i className={`course-dot ${course.color}-dot`} />
              {course.name}
            </NavLink>
          ))}

          {recentCourses.length > 3 && (
            <button
              className="course-expand-toggle"
              type="button"
              aria-label={
                coursesExpanded
                  ? 'Mostrar solo los tres cursos más recientes'
                  : 'Ver más cursos'
              }
              aria-expanded={coursesExpanded}
              onClick={() => setCoursesExpanded((expanded) => !expanded)}
            >
              {coursesExpanded ? 'ver menos cursos' : 'ver más cursos'}
            </button>
          )}
        </nav>

        {selectedCourse && (
          <section
            className="selected-course-nav"
            aria-label={`Secciones de ${selectedCourse.name}`}
          >
            <div className="selected-course-heading">
              <i className={`course-dot ${selectedCourse.color}-dot`} />
              <span>{selectedCourse.name}</span>
            </div>

            {chatCreateError && (
              <p className="chat-create-error" role="alert">
                {chatCreateError}
              </p>
            )}

            <NavLink
              to={`/cursos/${selectedCourse.id}`}
              end
              onClick={close}
            >
              <GraduationCap size={15} />
              Resumen
            </NavLink>

            <NavLink
              to={`/cursos/${selectedCourse.id}/materiales`}
              onClick={close}
            >
              <FileText size={15} />
              Materiales
            </NavLink>

            <NavLink
              to={`/cursos/${selectedCourse.id}/examenes`}
              onClick={close}
            >
              <ExamIcon size={15} />
              Exámenes
            </NavLink>

            <div className="sidebar-expandable-row">
              <NavLink
                to={`/cursos/${selectedCourse.id}/roadmap`}
                onClick={close}
              >
                <Map size={15} />
                Sesiones de estudio
              </NavLink>
              <button
                className="nav-disclosure"
                type="button"
                aria-label={sessionsExpanded ? 'Contraer clases' : 'Desplegar clases'}
                aria-expanded={sessionsExpanded}
                onClick={() => setSessionsExpanded((expanded) => !expanded)}
              >
                <ChevronRight size={15} />
              </button>
            </div>

            {sessionsExpanded && (
              <div className="session-tree-list">
                {roadmapClasses.length ? roadmapClasses.map((lesson) => (
                  <button
                    className="session-tree-class"
                    key={lesson.key}
                    type="button"
                    onClick={() => void startStudyClass(lesson.title)}
                  >
                    <span>{String(lesson.number).padStart(2, '0')}</span>
                    {lesson.title}
                  </button>
                )) : (
                  <p className="sidebar-list-message">
                    El plan todavía no tiene clases.
                  </p>
                )}
              </div>
            )}

            <div className="sidebar-expandable-row">
              <NavLink
                to={`/cursos/${selectedCourse.id}/chat`}
                onClick={close}
                className="chat-link"
              >
                <MessageCircle size={15} />
                Chats
              </NavLink>
              <button
                className="nav-disclosure"
                type="button"
                aria-label={chatsExpanded ? 'Contraer chats' : 'Desplegar chats'}
                aria-expanded={chatsExpanded}
                onClick={() => setChatsExpanded((expanded) => !expanded)}
              >
                <ChevronRight size={15} />
              </button>
              <button
                className="chat-create-button"
                type="button"
                onClick={() => void startNewChat()}
                aria-label="Crear chat nuevo"
                title="Crear chat nuevo"
              >
                <Plus size={16} />
              </button>
            </div>

            {chatsExpanded &&
              (recentChats.length ? (
                recentChats.map((conversation) => (
                  <div className="chat-tree" key={conversation.id}>
                    <span className="chat-tree-branch">└</span>

                    <NavLink
                      to={`/cursos/${selectedCourse.id}/chat?conversation=${encodeURIComponent(conversation.id)}`}
                      onClick={close}
                      className={({ isActive }) =>
                        isActive && conversation.id === activeConversationId
                          ? 'active'
                          : ''
                      }
                    >
                      <BookOpen size={13} />
                      <span>{conversation.title}</span>
                    </NavLink>
                  </div>
                ))
              ) : (
                <p className="sidebar-list-message">Todavía no hay chats.</p>
              ))}
          </section>
        )}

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

          {selectedCourse && routeCourseId && <CourseBreadcrumb courseId={selectedCourse.id} courseName={selectedCourse.name} current={sectionName} backTo={sectionName ? `/cursos/${selectedCourse.id}` : '/'} />}
          {(!selectedCourse || !routeCourseId) && <div className="breadcrumb">Mi espacio <b>/</b> <strong>Aprendizaje</strong></div>}

          <div className="top-actions">
            <button
              className="logout-button"
              type="button"
              onClick={() => void logout()}
            >
              Cerrar sesión
            </button>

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

        <div className="page-content">{children}</div>
      </main>
    </div>
  )
}
