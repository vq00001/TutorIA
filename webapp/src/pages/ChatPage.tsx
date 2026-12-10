import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowLeft, CheckCircle2 } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { ChatComposer } from '../components/chat/ChatComposer'
import { MessageRenderer } from '../components/chat/MessageRenderer'
import { useAppData } from '../contexts/AppDataContext'
import { updateStudySession } from '../services/databaseApi'
import { getStudyConversation, rememberStudyConversation } from '../services/studyConversations'
import { chooseIcon } from '../styles/icons'
import { CourseBreadcrumb } from '../components/ui/CourseBreadcrumb'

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
  const lesson = searchParams.get('lesson')
  const studySessionId = searchParams.get('studySession')
  const [sessionFinished, setSessionFinished] = useState(false)
  const [sessionNotice, setSessionNotice] = useState('')
  const initializedLesson = useRef<string | null>(null)

  const course = data.courses.find((item) => item.id === courseId)

  const allMessages = course ? (data.messagesByCourse[course.id] ?? []) : []
  const selectedConversation = searchParams.get('conversation')
  const messages = course
    ? (selectedConversation ? allMessages.filter((message) => message.conversationId === selectedConversation) : allMessages)
    : []

  const materials = course
    ? (data.materialsByCourse[course.id] ?? [])
    : []

  const graph = course
    ? (data.graphsByCourse[course.id] ?? { nodes: [], edges: [] })
    : { nodes: [], edges: [] }

  const scrollRef = useRef<HTMLDivElement>(null)

  const userInitials =
    data.profile?.displayName
      .split(/\s+/)
      .map((part) => part[0])
      .slice(0, 2)
      .join('') ?? '·'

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
    if (data.status !== 'ready' || !lesson || !studySessionId || !courseId || initializedLesson.current === lessonKey) return
    initializedLesson.current = lessonKey
    void (async () => {
      try {
        let conversationId = getStudyConversation(courseId, studySessionId, lesson)
        if (!conversationId) {
          const conversation = await data.createConversation(courseId)
          conversationId = conversation.id
          rememberStudyConversation(courseId, studySessionId, lesson, conversationId)
        }

        const params = new URLSearchParams(searchParams)
        params.set('conversation', conversationId)
        navigate({ search: params.toString() }, { replace: true })

        const conversationMessages = (data.messagesByCourse[courseId] ?? [])
          .filter((message) => message.conversationId === conversationId)
        if (!conversationMessages.length) {
          await data.sendPrompt(courseId, `Quiero estudiar la clase «${lesson}» de forma estructurada. Empieza explicando el objetivo de aprendizaje, luego presenta una explicación clara por pasos, un ejemplo aplicado y una pregunta breve para comprobar mi comprensión. Después responde mis preguntas manteniendo el foco en esta clase.`, [], conversationId)
        }
      } catch (error) {
        setSessionNotice(error instanceof Error ? error.message : 'No se pudo iniciar la conversación de estudio.')
      }
    })()
  }, [courseId, data.createConversation, data.messagesByCourse, data.sendPrompt, data.status, lesson, navigate, searchParams, studySessionId])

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
      await updateStudySession(courseId, studySessionId, 'finish')
      setSessionFinished(true)
      setSessionNotice('Clase marcada como completada.')
    } catch (error) { setSessionNotice(error instanceof Error ? error.message : 'No se pudo finalizar la clase.') }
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

        <div className="chat-course-title">
          <span className={`course-emblem ${course.color}-emblem`}>
            {course.icon}
          </span>

          <div>
            <h1>{lesson ? `Clase: ${lesson}` : course.name}</h1>
          </div>
          <div className="chat-session-bar">
            <span className="live-dot" />
            Sesión de aprendizaje · {course.name}
          </div>
          <Link className="chat-exams-link" to={`/cursos/${course.id}/examenes`}>Ver exámenes →</Link>

        </div>
      </div>

      {lesson && <section className="lesson-session-banner"><div><span className="eyebrow">CLASE GUIADA</span><p>TutorIA te acompañará con objetivo, explicación, ejemplo y preguntas de repaso.</p></div>{studySessionId && <button type="button" className="secondary-button" disabled={sessionFinished} onClick={() => void finishLesson()}>{sessionFinished ? <CheckCircle2 size={15} /> : null}{sessionFinished ? 'Clase completada' : 'Finalizar clase'}</button>}</section>}
      {sessionNotice && <p className="lesson-session-notice" role="status">{sessionNotice}</p>}

      <div className="chat-layout">
        {/* Main chat panel */}
        <section className="chat-main-panel">

          <div className="messages-scroll" ref={scrollRef}>
            <div className="session-date">Sesión actual</div>

            {messages.map((message) => {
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

            {messages.length === 0 && (
              <p className="context-empty">
                Escribe una pregunta para comenzar.
              </p>
            )}
          </div>

          {/* Message composer */}
          <div className="chat-compose-area">
            <ChatComposer courseId={course.id} conversationId={selectedConversation ?? undefined} />

            <small className="privacy-note">
              ✦ TutorIA puede cometer errores. Contrasta información importante
              con tus materiales.
            </small>
          </div>
        </section>

        {/* Course context panel */}
        <aside className="chat-context-panel">
          {/* Knowledge graph */}
          <div className="context-heading">
            <div>
              <h2>Ruta de Aprendizaje</h2>
            </div>

            <Link
              to={`/cursos/${course.id}/grafo`}
              aria-label="Abrir mapa completo"
            >
              ↗
            </Link>
          </div>

          {graph.nodes.length > 0 ? (
            <Suspense
              fallback={<div className="graph-loading">Cargando mapa…</div>}
            >
              <KnowledgeGraph data={graph} />
            </Suspense>
          ) : (
            <p className="context-empty">
              Este curso aún no tiene un mapa.
            </p>
          )}

          <div className="context-divider" />

          {/* Course materials */}
          <div className="context-subheading">
            <strong>Materiales del curso</strong>

            <Link to={`/cursos/${course.id}/materiales`}>
              Ver todos →
            </Link>
          </div>

          {materials.slice(0, 3).map((file) => {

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

          {materials.length === 0 && (
            <p className="context-empty">
              Todavía no hay materiales.
            </p>
          )}

          <Link
            className="add-material-link"
            to={`/cursos/${course.id}/materiales`}
          >
            ＋ Añadir material
          </Link>
        </aside>
      </div>
    </div>
  )
}
