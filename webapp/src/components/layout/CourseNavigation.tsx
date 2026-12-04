import { useCallback, useEffect, useState } from 'react'
import { MoreHorizontal, Plus } from 'lucide-react'
import { NavLink, useLocation } from 'react-router-dom'
import type { Course } from '../../types'
import { CourseActionsMenu, type CourseAction } from './CourseActionsMenu'

interface CourseNavItemProps {
  course: Course
  menuOpen: boolean
  onNavigate: () => void
  onToggleMenu: (anchor: HTMLButtonElement) => void
}

function CourseNavItem({ course, menuOpen, onNavigate, onToggleMenu }: CourseNavItemProps) {
  const className = menuOpen ? 'course-nav-item course-menu-open' : 'course-nav-item'

  return (
    <div className={className}>
      <NavLink to={`/cursos/${course.id}`} onClick={onNavigate}>
        <i className={`course-dot ${course.color}-dot`} />
        <span className="course-nav-name" title={course.name}>{course.name}</span>
      </NavLink>
      {course.myRole === 'coordinator' && (
        <button
          type="button"
          className="course-nav-more"
          aria-label={`Opciones de ${course.name}`}
          aria-expanded={menuOpen}
          onClick={(event) => onToggleMenu(event.currentTarget)}
        >
          <MoreHorizontal size={17} />
        </button>
      )}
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
  const closeMenu = useCallback(() => setSelection(null), [])

  useEffect(() => {
    closeMenu()
  }, [location.pathname, location.search, closeMenu])

  const menuCourse = courses.find(
    (course) => course.id === selection?.courseId && course.myRole === 'coordinator',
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
