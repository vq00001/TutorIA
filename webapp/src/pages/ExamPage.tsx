
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, BookOpenCheck, LoaderCircle } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import { ExamBuilder, type ExamTopic } from '../components/exams/ExamBuilder'
import { ExamCard } from '../components/exams/ExamCard'
import { useAppData } from '../contexts/AppDataContext'
import { groupExams, type ExamGroup } from '../features/exams/examList'
import {
  pendingExamGenerations,
  subscribeExamGenerations,
  type PendingExamGeneration,
} from '../services/examGenerations'
import { loadCourseExams } from '../services/examsApi'
import type { ExamSummary } from '../types/exams'

const KnowledgeGraph = lazy(() =>
  import('../components/graph/KnowledgeGraph').then((module) => ({
    default: module.KnowledgeGraph,
  })),
)

const TABS: { id: ExamGroup; label: string; intro: string; empty: string }[] = [
  {
    id: 'pending',
    label: 'Por rendir',
    intro: 'Prácticas que aún puedes comenzar, continuar o autoevaluar.',
    empty: 'No tienes exámenes pendientes',
  },
  {
    id: 'completed',
    label: 'Completados',
    intro: 'Exámenes rendidos y calificados. Abre uno para revisar tus respuestas.',
    empty: 'Aún no hay exámenes completados',
  },
  {
    id: 'retired',
    label: 'Retirados',
    intro: 'Exámenes retirados porque se eliminó alguna de sus fuentes. Conservan tu puntaje, pero no sus preguntas.',
    empty: 'No hay exámenes retirados',
  },
]

/** Lista de exámenes del curso y panel lateral con creación personal y grafo. */
export function ExamPage() {
  const { courseId = '' } = useParams()
  const { status, courses, graphsByCourse, loadError } = useAppData()
  const navigate = useNavigate()

  const course = courses.find((item) => item.id === courseId)

  const [tab, setTab] = useState<ExamGroup>('pending')
  const [exams, setExams] = useState<ExamSummary[]>([])
  const [examsState, setExamsState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [examsError, setExamsError] = useState('')

  // Carga de exámenes del curso; se descarta la respuesta si cambia el curso.
  useEffect(() => {
    if (!courseId) return
    const controller = new AbortController()
    setExams([])
    setExamsState('loading')
    setExamsError('')
    loadCourseExams(courseId, controller.signal)
      .then((loadedExams) => {
        setExams(loadedExams)
        setExamsState('ready')
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setExamsError(cause instanceof Error ? cause.message : 'No se pudieron cargar los exámenes.')
        setExamsState('error')
      })
    return () => controller.abort()
  }, [courseId])

  // Exámenes que se siguen generando; al terminar uno, la lista se actualiza sola.
  const [generating, setGenerating] = useState<PendingExamGeneration[]>([])
  useEffect(() => {
    if (!courseId) return
    let active = true
    setGenerating(pendingExamGenerations(courseId))
    const unsubscribe = subscribeExamGenerations((event) => {
      if (event.generation.courseId !== courseId) return
      setGenerating(pendingExamGenerations(courseId))
      if (event.type !== 'succeeded') return
      loadCourseExams(courseId)
        .then((loadedExams) => {
          if (active) setExams(loadedExams)
        })
        .catch(() => undefined)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [courseId])

  // Agrupación por estado derivado del último intento.
  const groups = useMemo(() => groupExams(exams), [exams])
  // La pestaña de retirados solo aparece si hay alguno (o si está seleccionada).
  const tabs = TABS.filter((item) => item.id !== 'retired' || groups.retired.length > 0 || tab === 'retired')
  const activeTab = TABS.find((item) => item.id === tab) ?? TABS[0]
  const shownExams = groups[activeTab.id]

  // Los hooks deben ejecutarse antes de cualquier retorno condicional.
  const graph = graphsByCourse[courseId]
  // Las claves de los nodos del grafo del curso son los IDs de concepto.
  const topics = useMemo<ExamTopic[]>(() => (graph?.nodes ?? []).map((item) => {
    const [key, attributes] = Array.isArray(item) ? item : [item.key, item.attributes]
    const attrs = attributes ?? {}
    return { id: String(key), label: String(attrs.label ?? attrs.name ?? attrs.title ?? key) }
  }), [graph])

  // Estados de carga y errores.
  if (status === 'loading') {
    return <div className="page-loading">Cargando exámenes…</div>
  }

  if (status === 'error') {
    return (
      <div className="load-error">
        No se pudo cargar el curso. {loadError}
      </div>
    )
  }

  if (!course) {
    return (
      <div className="load-error">
        Curso no encontrado. <Link to="/">Volver a mis cursos</Link>
      </div>
    )
  }

  // Abre el examen recién generado; la rendición inicia el intento.
  const handleGenerate = (examId: string) => {
    navigate(`/cursos/${course.id}/examen/${examId}`)
  }

  return (
    <section className="exam-page">
      {/* Navegación */}
      {/* Encabezado */}
      <header className="exam-page-heading roadmap-header">
        <div>
          <span className="eyebrow">PRACTICA Y MIDE TU AVANCE</span>
          <h1>Exámenes</h1>
          <p>
            Revisa tus evaluaciones y prepara una práctica a tu medida.
          </p>
        </div>
        <Link className="roadmap-back-link" to={`/cursos/${course.id}`}><ArrowLeft size={15} /> Volver al curso</Link>
      </header>

      {/* Contenido principal */}
      <div className="exam-page-layout">
        <main className="exam-list-column">
          {/* Pestañas */}
          <div className="exam-tabs" role="tablist" aria-label="Exámenes del curso">
            {tabs.map((item) => (
              <button
                key={item.id}
                id={`exam-tab-${item.id}`}
                role="tab"
                aria-selected={tab === item.id}
                aria-controls="exam-tab-panel"
                className={tab === item.id ? 'active' : ''}
                onClick={() => setTab(item.id)}
              >
                {item.label}
                <span>{groups[item.id].length + (item.id === 'pending' ? generating.length : 0)}</span>
              </button>
            ))}
          </div>

          <div id="exam-tab-panel" role="tabpanel" aria-labelledby={`exam-tab-${activeTab.id}`}>
            <p className="exam-section-intro">{activeTab.intro}</p>

            {examsState === 'loading' && (
              <div className="page-loading" role="status">Cargando exámenes…</div>
            )}
            {examsState === 'error' && (
              <div className="load-error" role="alert">{examsError}</div>
            )}

            {/* Lista de exámenes */}
            <div className="exam-card-list">
              {activeTab.id === 'pending' &&
                generating.map((generation) => (
                  <article className="exam-card state-generating" key={generation.jobId} role="status">
                    <div className="exam-card-icon" aria-hidden="true">
                      <LoaderCircle className="exam-generating-spinner" size={19} />
                    </div>
                    <div className="exam-card-content">
                      <h3>Generando examen…</h3>
                      <p className="exam-card-note">
                        Solicitado a las{' '}
                        {new Date(generation.requestedAt).toLocaleTimeString('es-CL', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        . Aparecerá aquí cuando esté listo y te avisaremos.
                      </p>
                    </div>
                  </article>
                ))}
              {shownExams.map((exam) => (
                <ExamCard key={exam.id} exam={exam} courseId={course.id} />
              ))}
            </div>

            {/* Estado vacío */}
            {examsState === 'ready' && shownExams.length === 0 &&
              !(activeTab.id === 'pending' && generating.length > 0) && (
              <div className="exam-empty">
                <BookOpenCheck size={25} />
                <strong>{activeTab.empty}</strong>
                {activeTab.id === 'pending' && (
                  <span>Genera una práctica personal para empezar a estudiar.</span>
                )}
              </div>
            )}
          </div>
        </main>

        {/* Panel lateral */}
        <aside className="exam-aside">
          <ExamBuilder
            key={course.id}
            courseId={course.id}
            topics={topics}
            onGenerate={handleGenerate}
          />

          {/* Grafo de conocimiento */}
          <section className="exam-graph-card">
            <div className="exam-aside-heading">
              <div className="builder-icon graph-icon">⌘</div>

              <div>
                <h2>Ruta de aprendizaje</h2>
                <p>Conceptos de {course.name}</p>
              </div>

              <Link
                to={`/cursos/${course.id}/grafo`}
                aria-label="Abrir grafo completo"
              >
                ↗
              </Link>
            </div>

            {graph?.nodes.length ? (
              <Suspense
                fallback={
                  <div className="graph-loading">Cargando mapa…</div>
                }
              >
                <KnowledgeGraph data={graph} />
              </Suspense>
            ) : (
              <div className="exam-graph-empty">
                El grafo aparecerá cuando haya conceptos disponibles.
              </div>
            )}

            <Link
              className="exam-graph-link"
              to={`/cursos/${course.id}/grafo`}
            >
              Explorar mapa completo →
            </Link>
          </section>
        </aside>
      </div>
    </section>
  )
}
