
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, BookOpenCheck } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import { ExamBuilder, type ExamTopic } from '../components/exams/ExamBuilder'
import { ExamCard } from '../components/exams/ExamCard'
import { useAppData } from '../contexts/AppDataContext'
import {
  loadCourseExams,
} from '../services/examsApi'
import type { ExamSummary } from '../types/exams'

const KnowledgeGraph = lazy(() =>
  import('../components/graph/KnowledgeGraph').then((module) => ({
    default: module.KnowledgeGraph,
  })),
)

type ExamTab = 'upcoming' | 'history'

/** Lista de exámenes del curso y panel lateral con creación personal y grafo. */
export function ExamPage() {
  const { courseId = '' } = useParams()
  const { status, courses, graphsByCourse, loadError } = useAppData()
  const navigate = useNavigate()

  const course = courses.find((item) => item.id === courseId)

  const [tab, setTab] = useState<ExamTab>('upcoming')
  const [exams, setExams] = useState<ExamSummary[]>([])
  const [examsState, setExamsState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [examsError, setExamsError] = useState('')
  const [notice, setNotice] = useState('')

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

  // Filtrado de exámenes según la pestaña seleccionada.
  const shownExams = useMemo(
    () =>
      exams.filter((exam) =>
        tab === 'history'
          ? exam.status === 'completed'
          : exam.status !== 'completed',
      ),
    [exams, tab],
  )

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

  // Reprograma un examen para dentro de una semana.
  // const handleReschedule = (exam: ExamSummary) => {
  //   const scheduledAt = new Date(
  //     Date.now() + 7 * 24 * 60 * 60 * 1000,
  //   ).toISOString()
  //
  //   void rescheduleExam(exam.id, scheduledAt).then(() => {
  //     setExams((current) =>
  //       current.map((item) =>
  //         item.id === exam.id ? { ...item, scheduledAt } : item,
  //       ),
  //     )
  //
  //     setNotice(
  //       `“${exam.title}” se reprogramó para dentro de una semana.`,
  //     )
  //   })
  // }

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
          <div
            className="exam-tabs"
            role="tablist"
            aria-label="Exámenes del curso"
          >
            <button
              role="tab"
              aria-selected={tab === 'upcoming'}
              className={tab === 'upcoming' ? 'active' : ''}
              onClick={() => setTab('upcoming')}
            >
              Próximos y sugeridos
              <span>
                {exams.filter((exam) => exam.status !== 'completed').length}
              </span>
            </button>

            <button
              role="tab"
              aria-selected={tab === 'history'}
              className={tab === 'history' ? 'active' : ''}
              onClick={() => setTab('history')}
            >
              Históricos
              <span>
                {exams.filter((exam) => exam.status === 'completed').length}
              </span>
            </button>
          </div>

          {/* Aviso */}
          {notice && (
            <div className="exam-notice" role="status">
              <BookOpenCheck size={16} />
              {notice}

              <button
                onClick={() => setNotice('')}
                aria-label="Cerrar aviso"
              >
                ×
              </button>
            </div>
          )}

          {/* Descripción de la sección */}
          {tab === 'upcoming' && (
            <p className="exam-section-intro">
              Evaluaciones programadas y prácticas recomendadas según tu
              avance en {course.name}.
            </p>
          )}

          {tab === 'history' && (
            <p className="exam-section-intro">
              Consulta tus exámenes rendidos y sus resultados.
            </p>
          )}

          {examsState === 'loading' && (
            <div className="page-loading" role="status">Cargando exámenes…</div>
          )}
          {examsState === 'error' && (
            <div className="load-error" role="alert">{examsError}</div>
          )}

          {/* Lista de exámenes */}
          <div className="exam-card-list">
            {shownExams.map((exam) => (
              <ExamCard
                key={exam.id}
                exam={exam}
                courseId={course.id}
              // onReschedule={handleReschedule}
              />
            ))}
          </div>

          {/* Estado vacío */}
          {examsState === 'ready' && shownExams.length === 0 && (
            <div className="exam-empty">
              <BookOpenCheck size={25} />

              <strong>
                {tab === 'history'
                  ? 'Aún no hay exámenes rendidos'
                  : 'No tienes exámenes próximos'}
              </strong>

              <span>
                Genera una práctica personal para empezar a estudiar.
              </span>
            </div>
          )}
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
