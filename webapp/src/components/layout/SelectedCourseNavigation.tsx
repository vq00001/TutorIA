import { BookOpen, FileText, GraduationCap, Map as MapIcon, MessageCircle, Network } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import type { Course, ChatMessage } from '../../types'
import { getRecentConversations } from './courseHistory'


const SECTIONS = [
  { path: '', label: 'Resumen', icon: GraduationCap },
  { path: '/chat', label: 'Chat', icon: MessageCircle },
  { path: '/materiales', label: 'Materiales', icon: FileText },
  { path: '/roadmap', label: 'Ruta de estudio', icon: MapIcon },
  { path: '/grafo', label: 'Grafo de conceptos', icon: Network },
]

interface Props {
  course: Course
  messages: ChatMessage[]
  onNavigate: () => void
}

export function SelectedCourseNavigation({ course, messages, onNavigate }: Props) {
  const basePath = `/cursos/${course.id}`
  const conversations = getRecentConversations(messages)

  return (
    <section className="selected-course-nav" aria-label={`Secciones de ${course.name}`}>
      <div className="selected-course-heading">
        <i className={`course-dot ${course.color}-dot`} />
        <span>{course.name}</span>
      </div>

      {SECTIONS.map(({ path, label, icon: Icon }) => (
        <NavLink
          key={path}
          to={basePath + path}
          end={path === ''}
          onClick={onNavigate}
        >
          <Icon size={15} />
          {label}
        </NavLink>
      ))}

      {conversations.map(({ id, title }) => (
        <div className="chat-tree" key={id}>
          <span className="chat-tree-branch">└</span>
          <NavLink
            to={`${basePath}/chat?conversation=${encodeURIComponent(id)}`}
            onClick={onNavigate}
          >
            <BookOpen size={13} />
            {title}
          </NavLink>
        </div>
      ))}
    </section>
  )
}
