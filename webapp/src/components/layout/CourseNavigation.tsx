import { useCallback, useEffect, useState } from 'react'
import { MoreHorizontal, Plus } from 'lucide-react'
import { NavLink, useLocation } from 'react-router-dom'
import type { Course } from '../../types'
import { useAppData } from '../../contexts/AppDataContext'
import { CourseActionsMenu, type CourseAction } from './CourseActionsMenu'
import { getStudyConversationIds } from '../../services/studyConversations'

interface CourseNavItemProps {
  course: Course
  to: string
  menuOpen: boolean
  onNavigate: () => void
  onToggleMenu: (anchor: HTMLButtonElement) => void
}

function CourseNavItem({ course, to, menuOpen, onNavigate, onToggleMenu }: CourseNavItemProps) {
  const className = menuOpen ? 'course-nav-item course-menu-open' : 'course-nav-item'

  return (
    <div className={className}>
      <NavLink to={to} onClick={onNavigate}>
        <i className={`course-dot ${course.color}-dot`} />
        <span className="course-nav-name" title={course.name}>{course.name}</span>
      </NavLink>
      <button
        type="button"
        className="course-nav-more"
        aria-label={`Opciones de ${course.name}`}
        aria-expanded={menuOpen}
        onClick={(event) => onToggleMenu(event.currentTarget)}
      >
        <MoreHorizontal size={17} />
      </button>
    </div>
  )
}

interface CourseNavigationProps {
  courses: Course[]
  onNavigate: () => void
  onAction: (courseId: string, action: CourseAction) => void
}

interface MenuSelection {
  courseId: string
  anchor: HTMLButtonElement
}

export function CourseNavigation({ courses, onNavigate, onAction }: CourseNavigationProps) {
  const [selection, setSelection] = useState<MenuSelection | null>(null)
  const location = useLocation()
  const { conversationsByCourse } = useAppData()
  const closeMenu = useCallback(() => setSelection(null), [])

  useEffect(() => {
    closeMenu()
  }, [location.pathname, location.search, closeMenu])

  const menuCourse = courses.find(
    (course) => course.id === selection?.courseId,
  )

  function toggleMenu(courseId: string, anchor: HTMLButtonElement) {
    setSelection((current) => current?.courseId === courseId
      ? null
      : { courseId, anchor })
  }

  function navigate() {
    closeMenu()
    onNavigate()
  }

  function destinationFor(courseId: string) {
    const route = location.pathname.match(/^\/cursos\/([^/]+)(?:\/(.*))?$/)
    const currentCourseExists = courses.some((course) => course.id === route?.[1])
    const activeSection = currentCourseExists ? (route?.[2] ?? '').replace(/\/$/, '') : ''
    const base = `/cursos/${courseId}`

    if (!activeSection) return base
    if (activeSection === 'roadmap' || activeSection === 'grafo' || new URLSearchParams(location.search).has('lesson')) {
      return `${base}/roadmap`
    }
    if (activeSection === 'chat') {
      const studyConversationIds = getStudyConversationIds(courseId)
      const latestChat = (conversationsByCourse[courseId] ?? [])
        .filter((conversation) => !studyConversationIds.has(conversation.id))
        .sort((first, second) => Date.parse(second.updatedAt) - Date.parse(first.updatedAt))[0]
      return latestChat
        ? `${base}/chat?conversation=${encodeURIComponent(latestChat.id)}`
        : `${base}/chat`
    }
    if (activeSection.startsWith('examen/')) return `${base}/examenes`
    return `${base}/${activeSection}`
  }

  function selectAction(courseId: string, action: CourseAction) {
    closeMenu()
    onAction(courseId, action)
  }

  return (
    <>
      <div className="side-label courses-label">
        Mis cursos
        <NavLink to="/cursos/crear" onClick={navigate}>
          <Plus size={16} strokeWidth={2} />
        </NavLink>
      </div>

      <nav className="course-nav" aria-label="Mis cursos" tabIndex={0}>
        {courses.map((course) => (
          <CourseNavItem
            key={course.id}
            course={course}
            to={destinationFor(course.id)}
            menuOpen={selection?.courseId === course.id}
            onNavigate={navigate}
            onToggleMenu={(anchor) => toggleMenu(course.id, anchor)}
          />
        ))}
      </nav>

      {selection && menuCourse && (
        <CourseActionsMenu
          courseName={menuCourse.name}
          anchor={selection.anchor}
          onClose={closeMenu}
          onAction={(action) => selectAction(menuCourse.id, action)}
        />
      )}
    </>
  )
}
