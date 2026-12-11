import { useEffect, useState } from 'react'
import { BookOpen, ChevronRight, FileText, GraduationCap, Map, MessageCircle, Network, Plus, TrendingUp } from 'lucide-react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAppData } from '../../contexts/AppDataContext'
import { CHAT_HISTORY_LIMIT, listStudySessions, startStudySession, updateStudySession } from '../../services/databaseApi'
import { getStudyConversationIds } from '../../services/studyConversations'
import { ExamIcon } from '../../styles/icons'
import type { Course } from '../../types'

interface Props {
  course: Course
  onNavigate: () => void
}

export function SelectedCourseNavigation({ course, onNavigate }: Props) {
  const location = useLocation()
  const navigate = useNavigate()
  const { graphsByCourse, conversationsByCourse, createConversation } = useAppData()
  const [chatCreateError, setChatCreateError] = useState('')
  const [chatsExpanded, setChatsExpanded] = useState(false)
  const [sessionsExpanded, setSessionsExpanded] = useState(false)
  const activeConversationId = new URLSearchParams(location.search).get('conversation')
  const studySearchParams = new URLSearchParams(location.search)
  const activeStudyNodeId = location.pathname === `/cursos/${course.id}/chat` && studySearchParams.has('studySession')
    ? studySearchParams.get('nodeId')
    : null
  const roadmapClasses = course
    ? (graphsByCourse[course.id]?.nodes ?? []).map((item, index) => {
      const [key, attributes] = Array.isArray(item) ? item : [item.key, item.attributes]
      const details = attributes ?? {}
      return {
        key: String(key),
        title: String(details.label ?? details.name ?? details.title ?? key),
        number: index + 1,
      }
    })
    : []
  const studyConversationIds = course ? getStudyConversationIds(course.id) : new Set<string>()
  const recentChats = course
    ? (conversationsByCourse[course.id] ?? [])
      .filter((conversation) => !studyConversationIds.has(conversation.id))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, CHAT_HISTORY_LIMIT)
    : []

  useEffect(() => {
    if (activeStudyNodeId) setSessionsExpanded(true)
  }, [activeStudyNodeId])

  async function startNewChat() {
    setChatCreateError('')
    try {
      const conversation = await createConversation(course.id)
      navigate(`/cursos/${course.id}/chat?conversation=${encodeURIComponent(conversation.id)}`)
      onNavigate()
    } catch (error) {
      setChatCreateError(error instanceof Error ? error.message : 'No se pudo iniciar un chat nuevo.')
    }
  }

  async function startStudyClass(nodeId: string, title: string) {
    setChatCreateError('')
    try {
      const sessions = await listStudySessions(course.id)
      const existingSession = sessions.find((session) =>
        !session.endedAt && localStorage.getItem(`tutoria-study-topic:${course.id}:${session.id}`) === title,
      )
      if (existingSession) {
        const params = new URLSearchParams({ lesson: title, nodeId, origin: 'course', studySession: existingSession.id })
        navigate(`/cursos/${course.id}/chat?${params.toString()}`)
        onNavigate()
        return
      }

      const activeSessions = sessions.filter((session) => !session.endedAt)
      const finishedSessions = await Promise.all(
        activeSessions.map((session) => updateStudySession(course.id, session.id, 'finish')),
      )
      if (finishedSessions.some((session) => !session.endedAt)) throw new Error('No se pudo cerrar la sesión anterior.')
      const session = await startStudySession(course.id)
      localStorage.setItem(`tutoria-study-topic:${course.id}:${session.id}`, title)
      const params = new URLSearchParams({ lesson: title, nodeId, origin: 'course', studySession: session.id })
      navigate(`/cursos/${course.id}/chat?${params.toString()}`)
      onNavigate()
    } catch (error) {
      setChatCreateError(error instanceof Error ? error.message : 'No se pudo iniciar la clase.')
    }
  }
  return (
    <section
      className="selected-course-nav"
      aria-label={`Secciones de ${course.name}`}
    >
      <div className="selected-course-heading">
        <i className={`course-dot ${course.color}-dot`} />
        <span>{course.name}</span>
      </div>

      {chatCreateError && (
        <p className="chat-create-error" role="alert">
          {chatCreateError}
        </p>
      )}

      <NavLink
        to={`/cursos/${course.id}`}
        end
        onClick={onNavigate}
      >
        <GraduationCap size={15} />
        Resumen
      </NavLink>

      <NavLink
        to={`/cursos/${course.id}/materiales`}
        onClick={onNavigate}
      >
        <FileText size={15} />
        Materiales
      </NavLink>


      <NavLink
        to={`/cursos/${course.id}/examenes`}
        onClick={onNavigate}
      >
        <ExamIcon size={15} />
        Exámenes
      </NavLink>

      <NavLink
        to={`/cursos/${course.id}/progreso`}
        onClick={onNavigate}
      >
        <TrendingUp size={15} />
        Progreso
      </NavLink>

      <div className="sidebar-expandable-row">
        <NavLink
          to={`/cursos/${course.id}/roadmap`}
          onClick={onNavigate}
          className={`chat-link${activeStudyNodeId ? ' active' : ''}`}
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
              className={`session-tree-class${lesson.key === activeStudyNodeId ? ' session-tree-class-active' : ''}`}
              key={lesson.key}
              type="button"
              aria-current={lesson.key === activeStudyNodeId ? 'page' : undefined}
              title={lesson.title}
              onClick={() => void startStudyClass(lesson.key, lesson.title)}
            >
              <span>{String(lesson.number).padStart(2, '0')}</span>
              <span>{lesson.title}</span>
            </button>
          )) : (
            <p className="sidebar-list-message">
              El plan todavía no tiene clases.
            </p>
          )}
        </div>
      )}

      <div
        className="sidebar-expandable-row"
        onClick={(event) => {
          if (event.target !== event.currentTarget) return
          setChatsExpanded(true)
          navigate(recentChats[0]
            ? `/cursos/${course.id}/chat?conversation=${encodeURIComponent(recentChats[0].id)}`
            : `/cursos/${course.id}/chat`)
          onNavigate()
        }}
      >
        <NavLink
          to={recentChats[0]
            ? `/cursos/${course.id}/chat?conversation=${encodeURIComponent(recentChats[0].id)}`
            : `/cursos/${course.id}/chat`}
          onClick={() => {
            setChatsExpanded(true)
            onNavigate()
          }}
          className={({ isActive }) =>
            `chat-link ${isActive && !activeStudyNodeId ? "active" : ""}`
          }        >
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
          <>
            {recentChats.map((conversation) => (
              <div className="chat-tree" key={conversation.id}>
                <span className="chat-tree-branch">└</span>

                <NavLink
                  to={`/cursos/${course.id}/chat?conversation=${encodeURIComponent(conversation.id)}`}
                  onClick={onNavigate}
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
            ))}
          </>
        ) : (
          <p className="sidebar-list-message">Todavía no hay chats.</p>
        ))}
    </section>
  )
}
