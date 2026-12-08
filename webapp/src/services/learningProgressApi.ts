import type { GraphologyExport } from '../types'
import {
  buildProgressViewData,
  type ApiConceptMastery,
  type ApiRecentExam,
  type ProgressViewData,
} from '../features/progress/progressData'
import { authorizedFetch } from './authApi'
import { responseError } from './utils'

async function getData<T>(courseId: string, endpoint: string, fallback: string): Promise<T> {
  const suffix = endpoint ? `/${endpoint}` : ''
  const response = await authorizedFetch(
    `/api/v1/courses/${encodeURIComponent(courseId)}/progress${suffix}`,
  )
  if (!response.ok) throw new Error(await responseError(response, fallback))
  const body = await response.json() as { data: T }
  return body.data
}

export async function loadCourseProgress(
  courseId: string,
  graph: GraphologyExport,
): Promise<ProgressViewData> {
  const [mastery, recentExams] = await Promise.all([
    getData<ApiConceptMastery[]>(courseId, '', 'No se pudo cargar el dominio de los conceptos.'),
    getData<ApiRecentExam[]>(courseId, 'recent-exams?limit=10', 'No se pudieron cargar los exámenes recientes.'),
  ])
  return buildProgressViewData(mastery, recentExams, graph)
}
