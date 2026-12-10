import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, CheckCircle2, Clock3, Minus, Plus, RotateCcw, RefreshCw, X } from 'lucide-react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import mermaid from 'mermaid'
import { useAppData } from '../contexts/AppDataContext'
import { createLearningGoal, getCourseProgress, listLearningGoals, listStudySessions, startStudySession, updateLearningGoalStatus, updateStudySession, type ConceptProgress, type LearningGoal, type StudySession } from '../services/databaseApi'
import type { GraphologyExport } from '../types'
import { GraphProposalPanel } from '../components/graph/GraphProposalPanel'
import { CourseBreadcrumb } from '../components/ui/CourseBreadcrumb'


function conceptsFromGraph(graph?: GraphologyExport) {
  if (!graph?.nodes.length) return []
  return graph.nodes.map((item, index) => {
    const [key, attributes] = Array.isArray(item) ? item : [item.key, item.attributes]
    const attrs = attributes ?? {}
    const title = String(attrs.label ?? attrs.name ?? attrs.title ?? key)
    return { key: String(key), title, description: String(attrs.description ?? ''), index }
  })
}

function safeId(value: string) { return `concept_${value.replace(/[^a-zA-Z0-9_]/g, '_')}` }

export function RoadmapPage() {
  const { courseId = '' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { status, courses, graphsByCourse, materialsByCourse, refreshGraph, loadError } = useAppData()
  const course = courses.find((item) => item.id === courseId)
  const nodes = useMemo(() => conceptsFromGraph(course ? graphsByCourse[course.id] : undefined), [course, graphsByCourse])
  const [sessions, setSessions] = useState<StudySession[]>([])
  const [conceptProgress, setConceptProgress] = useState<ConceptProgress[]>([])
  const [learningGoals, setLearningGoals] = useState<LearningGoal[]>([])
  const [goalTitle, setGoalTitle] = useState('')
  const [goalDate, setGoalDate] = useState('')
  const [goalConceptIds, setGoalConceptIds] = useState<string[]>([])
  const [goalBusy, setGoalBusy] = useState(false)
  const [lastTopic, setLastTopic] = useState('')
  const [sessionError, setSessionError] = useState('')
  const [starting, setStarting] = useState(false)
  const startingRef = useRef(false)
  const [graphFormOpen, setGraphFormOpen] = useState(false)
  useEffect(() => {
    if ((location.state as { openGraphProposal?: boolean } | null)?.openGraphProposal) {
      setGraphFormOpen(true)
      navigate(location.pathname, { replace: true, state: null })
    }
  }, [location.pathname, location.state, navigate])
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragOrigin = useRef({ x: 0, y: 0 })
  const diagramRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!course) return
    let live = true
    listStudySessions(course.id).then((data) => {
      if (!live) return
      setSessions(data)
      const previous = [...data].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0]
      if (previous) setLastTopic(localStorage.getItem(`tutoria-study-topic:${course.id}:${previous.id}`) ?? '')
    }).catch((error: unknown) => {
      if (live) setSessionError(error instanceof Error ? error.message : 'No se pudo cargar el historial.')
    })
    return () => { live = false }
  }, [course?.id])

  useEffect(() => {
    if (!course) return
    let live = true
    listLearningGoals(course.id).then((data) => { if (live) setLearningGoals(data) })
      .catch((error: unknown) => { if (live) setSessionError(error instanceof Error ? error.message : 'No se pudieron cargar los objetivos.') })
    return () => { live = false }
  }, [course?.id])

  useEffect(() => {
    if (!course) return
    let live = true
    getCourseProgress(course.id).then((data) => {
      if (live) setConceptProgress(data)
    }).catch((error: unknown) => {
      if (live) setSessionError(error instanceof Error ? error.message : 'No se pudo cargar el progreso de los conceptos.')
    })
    return () => { live = false }
  }, [course?.id])

  const definition = useMemo(() => {
    if (!nodes.length) return ''
    const links = course ? graphsByCourse[course.id]?.edges ?? [] : []
    const rows = ['flowchart LR']
    nodes.forEach((node) => rows.push(`  ${safeId(node.key)}["${node.title.replace(/["<>|]/g, ' ').replace(/[\r\n]+/g, ' ').trim()}"]`))
    links.forEach((edge) => {
      const [source, target] = Array.isArray(edge) ? [edge[0], edge[1]] : [edge.source, edge.target]
      if (nodes.some((node) => node.key === source) && nodes.some((node) => node.key === target)) rows.push(`  ${safeId(source)} --> ${safeId(target)}`)
    })
    return rows.join('\n')
  }, [course, graphsByCourse, nodes])

  useEffect(() => {
    let live = true
    if (!definition || !diagramRef.current) return
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: document.documentElement.dataset.theme === 'mocha' ? 'dark' : 'default', flowchart: { curve: 'basis', htmlLabels: true } })
    mermaid.render(`roadmap-${courseId.replace(/[^a-zA-Z0-9]/g, '')}`, definition).then(({ svg }) => {
      if (live && diagramRef.current) {
        diagramRef.current.innerHTML = svg
        diagramRef.current.querySelectorAll<SVGGElement>('g.node').forEach((element) => {
          const nodeId = element.id.replace(/^flowchart-/, '').replace(/-\d+$/, '')
          const topic = nodes.find((node) => safeId(node.key) === nodeId)
          if (!topic) return
          element.setAttribute('tabindex', '0')
          element.setAttribute('role', 'button')
          element.setAttribute('aria-label', `Comenzar clase: ${topic.title}`)
          element.style.cursor = 'pointer'
          element.addEventListener('click', () => { void openLesson(topic.key, topic.title) })
          element.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void openLesson(topic.key, topic.title) }
          })
        })
      }
    }).catch(() => { if (live && diagramRef.current) diagramRef.current.textContent = 'No se pudo dibujar el plan de estudio.' })
    return () => { live = false }
  }, [definition, courseId, nodes])

  if (status === 'loading') return <div className="page-loading">Cargando el plan de estudio…</div>
  if (status === 'error') return <div className="load-error">No se pudo cargar el plan. {loadError}</div>
  if (!course) return <div className="load-error">Curso no encontrado. <Link to="/">Volver a mis cursos</Link></div>

  const orderedSessions = [...sessions].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
  const lastSession = orderedSessions[0]
  const continueNode = nodes.find((node) => node.title === lastTopic) ?? nodes[0]
  const completedTopics = new Set(orderedSessions.filter((item) => item.endedAt).map((item) => localStorage.getItem(`tutoria-study-topic:${course.id}:${item.id}`)).filter((topic): topic is string => Boolean(topic)))
  const completedCount = completedTopics.size
  const dateLabel = (value: string) => new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))

  async function openLesson(nodeId: string, title: string, resumeSessionId?: string) {
    if (startingRef.current) return
    startingRef.current = true
    setStarting(true)
    setSessionError('')
    try {
      // Una sesión activa se reutiliza en el backend; cerrar la anterior evita
      // asociar dos nodos distintos al mismo intervalo de estudio.
      let sessionId = resumeSessionId
      if (!sessionId) {
        const currentSessions = await listStudySessions(courseId)
        await Promise.all(currentSessions.filter((item) => !item.endedAt).map((item) => updateStudySession(courseId, item.id, 'finish')))
        const session = await startStudySession(courseId)
        sessionId = session.id
        localStorage.setItem(`tutoria-study-topic:${courseId}:${session.id}`, title)
      }
      setLastTopic(title)
      const query = new URLSearchParams({ lesson: title, nodeId, origin: 'course', studySession: sessionId })
      navigate(`/cursos/${courseId}/chat?${query}`)
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : 'No se pudo iniciar la clase.')
    } finally {
      startingRef.current = false
      setStarting(false)
    }
  }

  async function addGoal(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!goalTitle.trim() || !goalConceptIds.length || goalBusy) return
    setGoalBusy(true)
    setSessionError('')
    try {
      await createLearningGoal(courseId, { title: goalTitle.trim(), conceptIds: goalConceptIds, targetDate: goalDate || null })
      setLearningGoals(await listLearningGoals(courseId))
      setGoalTitle('')
      setGoalDate('')
      setGoalConceptIds([])
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : 'No se pudo crear el objetivo.')
    } finally { setGoalBusy(false) }
  }

  async function changeGoal(goal: LearningGoal, state: 'completed' | 'archived') {
    if (goalBusy) return
    setGoalBusy(true)
    setSessionError('')
    try {
      await updateLearningGoalStatus(courseId, goal.id, state)
      setLearningGoals(await listLearningGoals(courseId))
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : 'No se pudo actualizar el objetivo.')
    } finally { setGoalBusy(false) }
  }



  return (
    <section className="roadmap-page">
      {/* Navegación */}
      {/* Encabezado */}
      <header className="roadmap-header">
        <div>
          <span className="eyebrow">TU RUTA DE APRENDIZAJE</span>
          <h1>Plan de estudio</h1>
          <p>
            {course.name} · Explora los temas y selecciona una clase para
            estudiar con TutorIA.
          </p>
        </div>

        <Link to={`/cursos/${course.id}`}>
          Volver al curso <ArrowRight size={15} />
        </Link>
      </header>

      {/* Diagrama del plan de estudio */}
      <section
        className="roadmap-diagram-card"
        aria-label="Diagrama del plan de estudio"
      >
        <div className="roadmap-diagram-heading">
          <div>
            <h2>Tu mapa de clases</h2>
            <p>Arrastra para moverte y usa los controles para acercar o alejar.</p>
          </div>

          {/* Controles de zoom */}
          <div className="roadmap-zoom-controls">
            {course.myRole === 'coordinator' && (
              <button
                type="button"
                aria-label={nodes.length ? 'Recalcular conceptos' : 'Crear conceptos'}
                onClick={() => setGraphFormOpen(true)}
              >
                <RefreshCw size={15} />
              </button>
            )}

            <button
              type="button"
              aria-label="Alejar"
              onClick={() => setZoom((value) => Math.max(.55, value - .15))}
            >
              <Minus size={16} />
            </button>

            <span>{Math.round(zoom * 100)}%</span>

            <button
              type="button"
              aria-label="Acercar"
              onClick={() => setZoom((value) => Math.min(2, value + .15))}
            >
              <Plus size={16} />
            </button>

            <button
              type="button"
              aria-label="Restablecer vista"
              onClick={() => {
                setZoom(1)
                setOffset({ x: 0, y: 0 })
              }}
            >
              <RotateCcw size={15} />
            </button>
          </div>
        </div>

        {/* Área interactiva del diagrama */}
        {nodes.length ? (
          <div
            className={`roadmap-viewport ${dragging ? 'is-dragging' : ''}`}
            ref={viewportRef}
            onPointerDown={(event) => {
              if (event.button !== 0) return

              setDragging(true)

              dragOrigin.current = {
                x: event.clientX - offset.x,
                y: event.clientY - offset.y,
              }

              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={(event) => {
              if (dragging) {
                setOffset({
                  x: event.clientX - dragOrigin.current.x,
                  y: event.clientY - dragOrigin.current.y,
                })
              }
            }}
            onPointerUp={() => setDragging(false)}
            onPointerCancel={() => setDragging(false)}
            onWheel={(event) => {
              if (event.ctrlKey || event.metaKey) {
                event.preventDefault()

                setZoom((value) =>
                  Math.min(
                    2,
                    Math.max(
                      .55,
                      value + (event.deltaY < 0 ? .08 : -.08),
                    ),
                  ),
                )
              }
            }}
          >
            <div
              className="roadmap-mermaid"
              ref={diagramRef}
              style={{
                transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
              }}
            />
          </div>
        ) : (
          /* Estado vacío */
          <div className="roadmap-empty">
            <BookOpen size={22} />
            <strong>Tu plan todavía no tiene temas</strong>
            <span>
              Genera conceptos desde los materiales del curso para crear el mapa.
            </span>

            {course.myRole === 'coordinator' && (
              <button
                className="primary-button"
                type="button"
                onClick={() => setGraphFormOpen(true)}
              >
                Crear conceptos
              </button>
            )}
          </div>
        )}

        {/* Lista de clases */}
        {nodes.length > 0 && (
          <div className="roadmap-lesson-list">
            <h3>Selecciona una clase</h3>

            <div>
              {nodes.map((node, index) => (
                <button
                  type="button"
                  key={node.key}
                  disabled={starting}
                  aria-label={`${node.title}${completedTopics.has(node.title) ? ', clase completada' : ''}`}
                  onClick={() => void openLesson(node.key, node.title)}
                >
                  <span className="roadmap-lesson-number">{index + 1}</span>

                  <span>
                    <strong>{node.title}</strong>

                    {node.description && (
                      <small>{node.description}</small>
                    )}
                    {(() => {
                      const mastery = conceptProgress.find((item) => item.concept_id === node.key)
                      if (!mastery) return <small>Dominio: sin datos</small>
                      const level = mastery.level === 'mastered' ? 'Dominado' : mastery.level === 'reinforce' ? 'Necesita refuerzo' : mastery.level === 'developing' ? 'En desarrollo' : 'Sin datos'
                      return <small>Dominio: {level} · {Math.round(mastery.score * 100)}% · {mastery.evidence_count} evidencias</small>
                    })()}
                  </span>

                  {completedTopics.has(node.title)
                    ? <span className="roadmap-lesson-complete-mark" aria-hidden="true"><CheckCircle2 size={17} /></span>
                    : <ArrowRight size={16} />}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Mensaje de error */}
      {sessionError && (
        <p className="roadmap-error" role="alert">
          {sessionError}
        </p>
      )}

      {/* Progreso y continuidad del estudio */}
      <section className="roadmap-progress-grid">
        <article className="roadmap-progress-card roadmap-continue-card">
          <span className="eyebrow">RETOMA DONDE QUEDASTE</span>

          <h2>
            {lastSession ? 'Tu última sesión' : 'Tu primera clase te espera'}
          </h2>

          <p>
            {lastSession
              ? `${lastTopic ? `${lastTopic} · ` : ''}${dateLabel(lastSession.startedAt)} · ${Math.round(lastSession.activeSeconds / 60)} min de estudio`
              : 'Elige un tema del mapa y empieza a aprender a tu ritmo.'}
          </p>

          <button
            className="primary-button"
            type="button"
            disabled={starting || !nodes.length}
            onClick={() =>
              continueNode && void openLesson(
                continueNode.key,
                continueNode.title,
                lastTopic && continueNode.title === lastTopic ? lastSession?.id : undefined,
              )
            }
          >
            {starting
              ? 'Abriendo clase…'
              : lastTopic
                ? 'Volver a la última clase'
                : 'Ir a la siguiente clase'}

            <ArrowRight size={15} />
          </button>
        </article>

        {/* Estadísticas de progreso */}
        <article className="roadmap-progress-card">
          <span className="eyebrow">TU PROGRESO</span>

          <div className="roadmap-progress-stats">
            <div>
              <strong>{completedCount}</strong>
              <span>clases completadas</span>
            </div>

            <div>
              <strong>{nodes.length}</strong>
              <span>clases en el plan</span>
            </div>
          </div>

          <div className="roadmap-progress-track">
            <i
              style={{
                width: `${nodes.length ? Math.min(100, completedCount / nodes.length * 100) : 0}%`,
              }}
            />
          </div>
        </article>
      </section>

      <section className="roadmap-history roadmap-goals">
        <div className="roadmap-section-title">
          <h2>Objetivos de aprendizaje</h2>
        </div>

        <form onSubmit={(event) => { void addGoal(event) }}>
          <label>
            Objetivo
            <input
              value={goalTitle}
              maxLength={255}
              required
              onChange={(event) => setGoalTitle(event.target.value)}
            />
          </label>

          <label>
            Fecha objetivo
            <input
              type="date"
              value={goalDate}
              onChange={(event) => setGoalDate(event.target.value)}
            />
          </label>

          <fieldset>
            <legend>Conceptos relacionados</legend>

            {nodes.map((node) => (
              <label key={node.key}>
                <input
                  type="checkbox"
                  checked={goalConceptIds.includes(node.key)}
                  onChange={(event) =>
                    setGoalConceptIds((current) =>
                      event.target.checked
                        ? [...current, node.key]
                        : current.filter((id) => id !== node.key)
                    )
                  }
                />
                {node.title}
              </label>
            ))}
          </fieldset>

          <button
            className="primary-button"
            type="submit"
            disabled={goalBusy || !nodes.length}
          >
            {goalBusy ? 'Guardando…' : 'Crear objetivo'}
          </button>
        </form>

        {learningGoals.length ? (
          <ol>
            {learningGoals.map((goal) => (
              <li key={goal.id}>
                <div>
                  <strong>{goal.title}</strong>
                  <small>
                    {goal.status} ·{' '}
                    {goal.concept_ids
                      .map((id) =>
                        nodes.find((node) => node.key === id)?.title ?? id
                      )
                      .join(', ')}
                    {goal.target_date ? ` · Fecha: ${goal.target_date}` : ''}
                  </small>
                </div>

                {goal.status === 'active' && (
                  <>
                    <button
                      type="button"
                      disabled={goalBusy}
                      onClick={() => void changeGoal(goal, 'completed')}
                    >
                      Completar
                    </button>

                    <button
                      type="button"
                      disabled={goalBusy}
                      onClick={() => void changeGoal(goal, 'archived')}
                    >
                      Archivar
                    </button>
                  </>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="roadmap-muted">Todavía no hay objetivos.</p>
        )}
      </section>
      {/* Historial de clases */}
      <section className="roadmap-history">
        <div className="roadmap-section-title">
          <div>
            <span className="eyebrow">HISTORIAL</span>
            <h2>Clases anteriores</h2>
          </div>

          <span>{completedCount} completadas</span>
        </div>

        {sessionError ? (
          <p className="roadmap-muted">
            No se pudo recuperar el historial. {sessionError}
          </p>
        ) : orderedSessions.length ? (
          <ol>
            {orderedSessions.map((session) => {
              const topic = localStorage.getItem(
                `tutoria-study-topic:${course.id}:${session.id}`,
              )

              return (
                <li key={session.id}>
                  <span className="roadmap-history-icon">
                    {session.endedAt ? (
                      <CheckCircle2 size={17} />
                    ) : (
                      <Clock3 size={17} />
                    )}
                  </span>

                  <div>
                    <strong>
                      {topic
                        ? `Clase: ${topic}`
                        : session.endedAt
                          ? 'Sesión completada'
                          : 'Sesión en curso'}
                    </strong>

                    <small>
                      {dateLabel(session.startedAt)} ·{' '}
                      {Math.round(session.activeSeconds / 60)} min activos
                    </small>
                  </div>

                  {session.endedAt ? (
                    <span className="roadmap-complete-label">
                      Completada
                    </span>
                  ) : (
                    <Link
                      to={`/cursos/${course.id}/chat${topic ? `?lesson=${encodeURIComponent(topic)}&` : '?'}studySession=${session.id}`}
                    >
                      Continuar
                    </Link>
                  )}
                </li>
              )
            })}
          </ol>
        ) : (
          <p className="roadmap-muted">
            Todavía no has tomado clases. Tu progreso aparecerá aquí.
          </p>
        )}
      </section>

      {/* Modal de creación o actualización del grafo */}
      {graphFormOpen && (
        <div
          className="graph-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setGraphFormOpen(false)
            }
          }}
        >
          <section
            className="graph-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="graph-modal-title"
          >
            <button
              className="graph-modal-close"
              type="button"
              aria-label="Cerrar"
              onClick={() => setGraphFormOpen(false)}
            >
              <X size={18} />
            </button>

            <h2 id="graph-modal-title">
              {nodes.length ? 'Recalcular conceptos' : 'Crear conceptos'}
            </h2>

            <GraphProposalPanel
              courseId={course.id}
              materials={materialsByCourse[course.id] ?? []}
              onApplied={async () => {
                await refreshGraph(course.id)
                setGraphFormOpen(false)
              }}
            />
          </section>
        </div>
      )}
    </section>
  )
}
