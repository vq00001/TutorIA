import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAppData } from '../contexts/AppDataContext'
import { loadConceptEvidence, loadCourseProgress } from '../services/learningProgressApi'
import type { ProgressViewData } from '../features/progress/progressData'
import type { GraphologyExport } from '../types'
import { ProgressOverview } from './ProgressOverview'
import '../prototypes/progressPreview/progress-preview.css'

type LoadState = 'loading' | 'ready' | 'error'
const EMPTY_GRAPH: GraphologyExport = { nodes: [], edges: [] }

export function CourseProgressPage() {
  const { courseId = '' } = useParams()
  const { status, courses, graphsByCourse, loadError } = useAppData()
  const course = courses.find((item) => item.id === courseId)
  const graph = graphsByCourse[courseId] ?? EMPTY_GRAPH
  const [data, setData] = useState<ProgressViewData | null>(null)
  const [progressState, setProgressState] = useState<LoadState>('loading')
  const [progressError, setProgressError] = useState('')

  useEffect(() => {
    if (status !== 'ready' || !course) return
    let active = true
    setProgressState('loading')
    setProgressError('')
    loadCourseProgress(course.id, graph).then((result) => {
      if (!active) return
      setData(result)
      setProgressState('ready')
    }).catch((error: unknown) => {
      if (!active) return
      setProgressError(error instanceof Error ? error.message : 'No se pudo cargar tu progreso.')
      setProgressState('error')
    })
    return () => { active = false }
  }, [course?.id, graph, status])

  const loadEvidence = useCallback(
    (conceptId: string, signal: AbortSignal) => loadConceptEvidence(courseId, conceptId, signal),
    [courseId],
  )

  if (status === 'loading') return <div className="page-loading">Cargando tu progreso…</div>
  if (status === 'error') return <div className="load-error">No se pudo cargar el curso. {loadError}</div>
  if (!course) return <div className="load-error">Curso no encontrado. <Link to="/">Volver a mis cursos</Link></div>
  if (progressState === 'loading') return <div className="page-loading">Cargando tu progreso…</div>
  if (progressState === 'error') return <div className="load-error" role="alert">No se pudo cargar tu progreso. {progressError}</div>

  return <ProgressOverview courseId={course.id} courseName={course.name} data={data ?? { concepts: [], recentExams: [], skipped: 0 }} graph={graph} loadEvidence={loadEvidence} />
}
