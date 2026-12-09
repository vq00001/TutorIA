import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, PanelRightClose, PanelRightOpen } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { ChatComposer } from '../components/chat/ChatComposer'
import { MessageRenderer } from '../components/chat/MessageRenderer'
import { useAppData } from '../contexts/AppDataContext'
import { startStudySession, updateStudySession } from '../services/databaseApi'
import { getStudyConversation, rememberStudyConversation } from '../services/studyConversations'
import { chooseIcon } from '../styles/icons'
import { CourseBreadcrumb } from '../components/ui/CourseBreadcrumb'
import { requestLesson, type NodeOrigin } from '../services/lessonApi'
import { useToast } from '../contexts/ToastContext'
import type { ChatMessage } from '../types'

const KnowledgeGraph = lazy(() =>
  import('../components/graph/KnowledgeGraph').then((module) => ({
    default: module.KnowledgeGraph,
  })),
)


export function ChatPage() {
  const { courseId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const data = useAppData()
  const toast = useToast()
  const lesson = searchParams.get('lesson')
  const studySessionId = searchParams.get('studySession')
  const nodeId = searchParams.get('nodeId')
  const lessonOrigin = searchParams.get('origin') === 'personal' ? 'personal' : 'course'
  const [sessionFinished, setSessionFinished] = useState(false)
  const [startingNextSession, setStartingNextSession] = useState(false)
  const [showChatContext, setShowChatContext] = useState(true)
  const [graphExpanded, setGraphExpanded] = useState(true)
  const [materialsExpanded, setMaterialsExpanded] = useState(true)
  const [sessionNotice, setSessionNotice] = useState('')
  const [lessonMarkdown, setLessonMarkdown] = useState('')
  const [lessonLoading, setLessonLoading] = useState(false)
  const [lessonRetry, setLessonRetry] = useState(0)
  const initializedLesson = useRef<string | null>(null)

  const course = data.courses.find((item) => item.id === courseId)

  const allMessages = course ? (data.messagesByCourse[course.id] ?? []) : []
  const selectedConversation = searchParams.get('conversation')
  const messages = course
    ? (selectedConversation ? allMessages.filter((message) => message.conversationId === selectedConversation) : allMessages)
    : []
  const lessonMessage: ChatMessage | null = lessonMarkdown && lesson
    ? {
        id: `lesson-${studySessionId ?? nodeId}`,
        conversationId: selectedConversation ?? undefined,
        role: 'assistant' as const,
        createdAt: new Date(),
        parts: [{ type: 'markdown' as const, content: lessonMarkdown }],
      }
    : null
  const chatMessages = lessonMessage ? [lessonMessage, ...messages] : messages

  const materials = course
    ? (data.materialsByCourse[course.id] ?? [])
    : []

  const graph = course
    ? (data.graphsByCourse[course.id] ?? { nodes: [], edges: [] })
    : { nodes: [], edges: [] }

  const studyNodes = graph.nodes.map((item) => {
    const [key, attributes] = Array.isArray(item) ? item : [item.key, item.attributes]
    const node = attributes ?? {}
    return { id: String(key), title: String(node.label ?? node.name ?? node.title ?? key) }
  })
  const currentLessonIndex = studyNodes.findIndex((node) => node.id === nodeId || node.title === lesson)
  const nextLesson = currentLessonIndex >= 0 ? studyNodes[currentLessonIndex + 1] : undefined
  const courseChats = course ? data.conversationsByCourse[course.id] ?? [] : []
  const activeChat = selectedConversation
    ? courseChats.find((conversation) => conversation.id === selectedConversation)
    : [...courseChats].sort((first, second) => Date.parse(second.updatedAt) - Date.parse(first.updatedAt))[0]
  const chatTitle = activeChat?.title || 'Nuevo chat'
  const shortChatTitle = chatTitle.length > 32 ? `${chatTitle.slice(0, 29).trimEnd()}…` : chatTitle

  const scrollRef = useRef<HTMLDivElement>(null)

  const userInitials =
    data.profile?.displayName
      .split(/\s+/)
      .map((part) => part[0])
      .slice(0, 2)
      .join('') ?? '·'

  useEffect(() => {
    setSessionFinished(false)
    setLessonMarkdown('')
    setSessionNotice('')
  }, [studySessionId])

  // Automatically scroll to the latest message.
  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: 'smooth',
    })
  }, [messages])

  useEffect(() => {
    if (data.status !== 'ready' || !lesson || !nodeId || !studySessionId || !courseId || initializedLesson.current === studySessionId) return
    initializedLesson.current = studySessionId
    setLessonLoading(true)
    const progressId = toast.showProgress('Preparando la lección…')
    void (async () => {
      try {
        let conversationId = getStudyConversation(courseId, studySessionId)
        if (!conversationId) {
          const conversation = await data.createConversation(courseId)
          conversationId = conversation.id
          rememberStudyConversation(courseId, studySessionId, conversationId)
        }

        const params = new URLSearchParams(searchParams)
        params.set('conversation', conversationId)
        navigate({ search: params.toString() }, { replace: true })
        const material = await requestLesson(courseId, nodeId, lessonOrigin as NodeOrigin)
        setLessonMarkdown(material.content.content_markdown)
      } catch (error) {
        initializedLesson.current = null
        setSessionNotice(error instanceof Error ? error.message : 'No se pudo iniciar la conversación de estudio.')
      } finally {
        toast.dismiss(progressId)
        setLessonLoading(false)
      }
    })()
  }, [courseId, data.createConversation, data.status, lesson, lessonOrigin, lessonRetry, navigate, nodeId, searchParams, studySessionId, toast])

  useEffect(() => {
    if (!studySessionId || !courseId || sessionFinished) return
    const timer = window.setInterval(() => {
      void updateStudySession(courseId, studySessionId, 'heartbeat').catch(() => setSessionNotice('No se pudo guardar el tiempo de estudio.'))
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [courseId, sessionFinished, studySessionId])

  async function finishLesson() {
    if (!studySessionId || !courseId) return
    try {
      const finishedSession = await updateStudySession(courseId, studySessionId, 'finish')
      if (!finishedSession.endedAt) throw new Error('El servidor no confirmó el cierre de la sesión.')
      setSessionFinished(true)
      setSessionNotice('')
    } catch (error) { setSessionNotice(error instanceof Error ? error.message : 'No se pudo finalizar la clase.') }
  }

  async function openNextLesson() {
    if (!courseId) return
    if (!nextLesson) {
      navigate(`/cursos/${courseId}/roadmap`)
      return
    }
    setStartingNextSession(true)
    setSessionNotice('')
    try {
      const nextSession = await startStudySession(courseId)
      localStorage.setItem(`tutoria-study-topic:${courseId}:${nextSession.id}`, nextLesson.title)
      const params = new URLSearchParams({
        lesson: nextLesson.title,
        nodeId: nextLesson.id,
        origin: 'course',
        studySession: nextSession.id,
      })
      navigate(`/cursos/${courseId}/chat?${params.toString()}`)
    } catch (error) {
      setSessionNotice(error instanceof Error ? error.message : 'No se pudo iniciar la siguiente clase.')
    } finally {
      setStartingNextSession(false)
    }
  }

  // Handle loading and error states.
  if (data.status === 'loading') {
    return <div className="page-loading">Cargando el curso…</div>
  }

  if (data.status === 'error') {
    return (
      <div className="load-error">
        No se pudo cargar el curso. {data.loadError}
      </div>
    )
  }

  if (!course) {
    return (
      <div className="load-error">
        No encontramos ese curso. <Link to="/">Volver a mis cursos</Link>
      </div>
    )
  }

  return (
    <div className="chat-page">
      {/* Course heading */}
      <div className="chat-page-heading">

        <div className={`chat-course-title${lesson ? ' chat-course-title-guided' : ''}`}>
          <span className={`course-emblem ${course.color}-emblem`}>
            {course.icon}
          </span>

          {lesson ? (
            <div className="guided-lesson-heading">
              <span className="eyebrow">CLASE GUIADA</span>
              <h1>{lesson}</h1>
              <p>{course.name}</p>
            </div>
          ) : (
            <>
              <div><h1>{course.name}</h1></div>
              <div className="chat-session-bar">
                <span className="live-dot" />
                <span title={chatTitle}>Chat · {shortChatTitle}</span>
              </div>
            </>
          )}

          {lesson && studySessionId && (
            <button
              type="button"
              className="secondary-button guided-lesson-action"
              disabled={lessonLoading || startingNextSession}
              onClick={() => void (sessionFinished ? openNextLesson() : finishLesson())}
            >
              {sessionFinished && nextLesson ? <ArrowRight size={15} /> : null}
              {startingNextSession ? 'Abriendo…' : sessionFinished ? (nextLesson ? 'Ir a siguiente sesión' : 'Volver al plan de estudio') : 'Finalizar sesión'}
            </button>
          )}

          <button
            type="button"
            className="chat-context-toggle"
            aria-label={showChatContext ? 'Ocultar grafo y materiales' : 'Mostrar grafo y materiales'}
            title={showChatContext ? 'Ocultar grafo y materiales' : 'Mostrar grafo y materiales'}
            aria-expanded={showChatContext}
            onClick={() => setShowChatContext((visible) => !visible)}
          >
            {showChatContext ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </button>

        </div>
      </div>

      {sessionNotice && <p className="lesson-session-notice" role="status">{sessionNotice}</p>}
      {lesson && !lessonMarkdown && !lessonLoading && sessionNotice && <button type="button" className="secondary-button" onClick={() => { setSessionNotice(''); setLessonRetry((value) => value + 1) }}>Reintentar lección</button>}

      <div className={`chat-layout${showChatContext ? '' : ' chat-layout-context-hidden'}`}>
        {/* Main chat panel */}
        <section className="chat-main-panel">

          <div className="messages-scroll" ref={scrollRef}>
            <div className="session-date">Sesión actual</div>

            {chatMessages.map((message) => {
              if (message.role === 'assistant') {
                return (
                  <article className="assistant-message" key={message.id}>
                    <span className="assistant-avatar">✳</span>

                    <div className="assistant-body">
                      <div className="message-author">
                        TutorIA
                        <small>
                          {message.awaitingResponse
                            ? 'Preparado para responder'
                            : 'Tutor de aprendizaje'}
                        </small>
                      </div>

                      <MessageRenderer message={message} />
                    </div>
                  </article>
                )
              }

              return (
                <article className="user-message" key={message.id}>
                  <div className="user-bubble">
                    <MessageRenderer message={message} />
                  </div>

                  <span className="avatar message-avatar">
                    {userInitials}
                  </span>
                </article>
              )
            })}

            {chatMessages.length === 0 && (
              <p className="context-empty">
                Escribe una pregunta para comenzar.
              </p>
            )}
          </div>

          {/* Message composer */}
          <div className="chat-compose-area">
            <ChatComposer courseId={course.id} conversationId={selectedConversation ?? undefined} lessonContext={lessonMarkdown || undefined} disabled={Boolean(lesson) && !lessonMarkdown} />

            <small className="privacy-note">
              ✦ TutorIA puede cometer errores. Contrasta información importante
              con tus materiales.
            </small>
          </div>
        </section>

        {/* Course context panel */}
        {showChatContext && <aside className="chat-context-panel">
          {/* Knowledge graph */}
          <div className="context-heading">
            <button type="button" className="context-section-toggle" aria-expanded={graphExpanded} onClick={() => setGraphExpanded((expanded) => !expanded)}>
              <ChevronDown size={14} />
              <h2>Ruta de Aprendizaje</h2>
            </button>
            <Link to={`/cursos/${course.id}/roadmap`} aria-label="Abrir plan de estudio">↗</Link>
          </div>

          {graphExpanded && (graph.nodes.length > 0 ? (
            <Suspense
              fallback={<div className="graph-loading">Cargando mapa…</div>}
            >
              <KnowledgeGraph data={graph} variant="chat" />
            </Suspense>
          ) : (
            <p className="context-empty">
              Este curso aún no tiene un mapa.
            </p>
          ))}

          <div className="context-divider" />

          {/* Course materials */}
          <div className="context-subheading">
            <button type="button" className="context-section-toggle" aria-expanded={materialsExpanded} onClick={() => setMaterialsExpanded((expanded) => !expanded)}>
              <ChevronDown size={14} />
              <strong>Materiales del curso</strong>
            </button>

            <Link to={`/cursos/${course.id}/materiales`}>
              Ver todos →
            </Link>
          </div>

          {materialsExpanded && materials.slice(0, 3).map((file) => {

            const FileICon = chooseIcon(file.name)

            const extensionIndex = file.name.lastIndexOf('.')

            const filename = extensionIndex > 0
              ? file.name.slice(0, extensionIndex)
              : file.name

            const extension = extensionIndex > 0
              ? file.name.slice(extensionIndex)
              : ''

            return (
              <div className="context-file" key={file.id}>
                <FileICon className="file-icon" />
                {/* {file.name} */}
                <span className="context-file-name" title={file.name}>
                  <span className="context-file-name-start">{filename}</span>
                  <span className="context-file-name-end">{extension}</span>
                </span>
              </div>
            )
          })}

          {materialsExpanded && materials.length === 0 && (
            <p className="context-empty">
              Todavía no hay materiales.
            </p>
          )}

          {materialsExpanded && <Link
            className="add-material-link"
            to={`/cursos/${course.id}/materiales`}
          >
            ＋ Añadir material
          </Link>}
        </aside>}
      </div>
    </div>
  )
}
