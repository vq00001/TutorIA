import { useAppData } from '../../contexts/AppDataContext'
import { ProgressOverview } from '../../pages/ProgressOverview'
import { previewProgressData } from './progressPreviewData'

const COURSE_ID = 'course-progress-preview'
const EMPTY_GRAPH = { nodes: [], edges: [] }

export function ProgressPreviewPage() {
  const { status, courses, graphsByCourse, loadError } = useAppData()
  const course = courses.find((item) => item.id === COURSE_ID)

  if (status === 'loading') return <div className="page-loading">Cargando vista de progreso…</div>
  if (status === 'error') return <div className="load-error">No se pudo cargar la vista. {loadError}</div>
  if (!course) return <div className="load-error">No se encontró el curso de muestra.</div>

  return <ProgressOverview
    courseName={course.name}
    data={previewProgressData}
    graph={graphsByCourse[course.id] ?? EMPTY_GRAPH}
    isPreview
  />
}
