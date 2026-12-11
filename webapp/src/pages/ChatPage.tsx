import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, LoaderCircle } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { ChatComposer } from '../components/chat/ChatComposer'
import { MessageRenderer } from '../components/chat/MessageRenderer'
import { useAppData } from '../contexts/AppDataContext'
import { getStudySession, startStudySession, updateStudySession } from '../services/databaseApi'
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

interface PreparedStudyLesson {
  conversationId: string
  markdown: string
}

const lessonPreparations = new Map<string, Promise<PreparedStudyLesson>>()
const preparedLessons = new Map<string, PreparedStudyLesson>()
const lessonProgressToasts = new Map<string, number>()


export function ChatPage() {
  const [searchParams] = useSearchParams()
  return <ChatPageContent key={searchParams.get('studySession') ?? 'chat'} />
}

function ChatPageContent() {
  const { courseId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const data = useAppData()
  const toast = useToast()
  const lesson = searchParams.get('lesson')
  const studySessionId = searchParams.get('studySession')
  const nodeId = searchParams.get('nodeId')
  const lessonOrigin = searchParams.get('origin') === 'personal' ? 'personal' : 'course'
  const [finishedSessionId, setFinishedSessionId] = useState<string | null>(null)
  const [sessionStateLoading, setSessionStateLoading] = useState(false)
  const [finishingSession, setFinishingSession] = useState(false)
  const [startingNextSession, setStartingNextSession] = useState(false)
  const [showChatContext, setShowChatContext] = useState(true)
  const [graphExpanded, setGraphExpanded] = useState(true)
  const [materialsExpanded, setMaterialsExpanded] = useState(true)
  const [sessionNotice, setSessionNotice] = useState('')
  const [preparedMarkdown, setPreparedMarkdown] = useState<{ sessionId: string; markdown: string } | null>(null)
  const [lessonLoading, setLessonLoading] = useState(false)
  const [lessonRetry, setLessonRetry] = useState(0)
  const initializedLesson = useRef<string | null>(null)

  const course = data.courses.find((item) => item.id === courseId)
  const sessionFinished = finishedSessionId === studySessionId
  const lessonMarkdown = preparedMarkdown?.sessionId === studySessionId ? preparedMarkdown.markdown : ''

  const allMessages = course ? (data.messagesByCourse[course.id] ?? []) : []
  const selectedConversation = searchParams.get('conversation')
  const messages = course
    ? (selectedConversation
      ? allMessages.filter((message) => message.conversationId === selectedConversation)
      : lesson && studySessionId ? [] : allMessages)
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
    setFinishedSessionId(null)
    setPreparedMarkdown(null)
    setSessionNotice('')
    if (!courseId || !studySessionId) {
      setSessionStateLoading(false)
      return
    }

    let active = true
    setSessionStateLoading(true)
    void getStudySession(courseId, studySessionId)
      .then((session) => {
        if (active && session.endedAt) setFinishedSessionId(studySessionId)
      })
      .catch((error: unknown) => {
        if (active) setSessionNotice(error instanceof Error ? error.message : 'No se pudo consultar la sesión.')
      })
      .finally(() => {
        if (active) setSessionStateLoading(false)
      })

    return () => { active = false }
  }, [courseId, studySessionId])

  // Automatically scroll to the latest message.
  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: 'smooth',
    })
  }, [messages])

  useEffect(() => {
    // La sesión puede repetirse entre clases (el backend reutiliza la abierta): se
    // inicializa una vez por sesión y clase.
    const lessonKey = `${courseId}:${studySessionId}:${lesson}`
    if (data.status !== 'ready' || !lesson || !nodeId || !studySessionId || !courseId || initializedLesson.current === lessonKey) return
    initializedLesson.current = lessonKey

    const preparationKey = `${courseId}:${studySessionId}:${nodeId}:${lessonOrigin}`
    const cachedLesson = preparedLessons.get(preparationKey)
    if (cachedLesson) {
      setPreparedMarkdown({ sessionId: studySessionId, markdown: cachedLesson.markdown })
      if (searchParams.get('conversation') !== cachedLesson.conversationId) {
        const params = new URLSearchParams(searchParams)
        params.set('conversation', cachedLesson.conversationId)
        navigate({ search: params.toString() }, { replace: true })
      }
      return
    }

    setLessonLoading(true)
    let progressId = lessonProgressToasts.get(preparationKey)
    if (progressId === undefined) {
      progressId = toast.showProgress(
        'Preparando la lección…',
        `/cursos/${courseId}/chat?${searchParams.toString()}`,
        'Volver a la lección',
      )
      lessonProgressToasts.set(preparationKey, progressId)
    }

    let preparation = lessonPreparations.get(preparationKey)
    if (!preparation) {
      preparation = (async () => {
        let conversationId = getStudyConversation(courseId, studySessionId, lesson)
        if (!conversationId) {
          const conversation = await data.createConversation(courseId)
          conversationId = conversation.id
          rememberStudyConversation(courseId, studySessionId, lesson, conversationId)
        }

        const material = await requestLesson(courseId, nodeId, lessonOrigin as NodeOrigin)
        return { conversationId, markdown: material.content.content_markdown }
      })()
      lessonPreparations.set(preparationKey, preparation)
      void preparation.then((result) => {
        preparedLessons.set(preparationKey, result)
      }).catch(() => {
        if (lessonPreparations.get(preparationKey) === preparation) {
          lessonPreparations.delete(preparationKey)
        }
      })
    }

    void (async () => {
      try {
        const prepared = await preparation
        const params = new URLSearchParams(searchParams)
        params.set('conversation', prepared.conversationId)
        if (params.get('conversation') !== searchParams.get('conversation')) {
          navigate({ search: params.toString() }, { replace: true })
        }
        setPreparedMarkdown({ sessionId: studySessionId, markdown: prepared.markdown })
      } catch (error) {
        initializedLesson.current = null
        setSessionNotice(error instanceof Error ? error.message : 'No se pudo iniciar la conversación de estudio.')
      } finally {
        if (lessonProgressToasts.get(preparationKey) === progressId) {
          toast.dismiss(progressId)
          lessonProgressToasts.delete(preparationKey)
        }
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
    if (!studySessionId || !courseId || finishingSession) return
    setFinishingSession(true)
    try {
      const finishedSession = await updateStudySession(courseId, studySessionId, 'finish')
      if (!finishedSession.endedAt) throw new Error('El servidor no confirmó el cierre de la sesión.')
      setFinishedSessionId(studySessionId)
      setSessionNotice('')
    } catch (error) { setSessionNotice(error instanceof Error ? error.message : 'No se pudo finalizar la clase.') }
    finally { setFinishingSession(false) }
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
            <>
              <div className="guided-lesson-heading">
                <span className="guided-course-name">{course.name}</span>
                <h1>{lesson}</h1>
              </div>
              {studySessionId ? (
                <div className="chat-session-bar guided-session-label">
                  <span className="live-dot" />
                  <span>Sesión de estudio</span>
                </div>
              ) : null}
            </>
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
              disabled={lessonLoading || sessionStateLoading || finishingSession || startingNextSession}
              onClick={() => void (sessionFinished ? openNextLesson() : finishLesson())}
            >
              {sessionFinished && nextLesson ? <ArrowRight size={15} /> : null}
              {sessionStateLoading ? 'Verificando sesión…' : finishingSession ? 'Finalizando…' : startingNextSession ? 'Abriendo…' : sessionFinished ? (nextLesson ? 'Ir a siguiente sesión' : 'Volver al plan de estudio') : 'Finalizar sesión'}
            </button>
          )}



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

            {lessonLoading && (
              <article className="assistant-message lesson-preparing-message" role="status">
                <span className="assistant-avatar">✳</span>
                <div className="assistant-body">
                  <div className="message-author">TutorIA</div>
                  <div className="lesson-preparing-copy">
                    Preparando lección <LoaderCircle className="lesson-preparing-spinner" size={15} />
                  </div>
                </div>
              </article>
            )}

            {chatMessages.length === 0 && !(lesson && studySessionId) && (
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
            <div className="context-heading-actions">
              <Link to={`/cursos/${course.id}/roadmap`} aria-label="Abrir plan de estudio">↗</Link>
              <button
                type="button"
                className="chat-context-tab chat-context-tab-open"
                aria-label="Ocultar panel derecho"
                title="Ocultar panel derecho"
                aria-expanded="true"
                onClick={() => setShowChatContext(false)}
              >
                <ChevronRight size={15} />
              </button>
            </div>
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
        {!showChatContext && (
          <button
            type="button"
            className="chat-context-tab chat-context-tab-closed"
            aria-label="Mostrar panel derecho"
            title="Mostrar panel derecho"
            aria-expanded="false"
            onClick={() => setShowChatContext(true)}
          >
            <ChevronLeft size={17} />
          </button>
        )}
      </div>
    </div>
  )
}
