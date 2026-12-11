import type { GraphologyExport } from '../types'
import {
  buildProgressViewData,
  type ApiConceptMastery,
  type ApiRecentExam,
  type ConceptEvidence,
  type ProgressViewData,
} from '../features/progress/progressData'
import { authorizedFetch } from './authApi'
import { responseError } from './utils'

async function getData<T>(courseId: string, endpoint: string, fallback: string, signal?: AbortSignal): Promise<T> {
  const suffix = endpoint ? `/${endpoint}` : ''
  const response = await authorizedFetch(
    `/api/v1/courses/${encodeURIComponent(courseId)}/progress${suffix}`,
    { signal },
  )
  if (!response.ok) throw new Error(await responseError(response, fallback))
  const body = await response.json() as { data: T }
  return body.data
}

export async function loadCourseProgress(
  courseId: string,
  graph: GraphologyExport,
): Promise<ProgressViewData> {
  // Cargas independientes: si fallan los exámenes recientes, el mapa se muestra igual.
  const [mastery, recentExams] = await Promise.allSettled([
    getData<ApiConceptMastery[]>(courseId, '', 'No se pudo cargar el dominio de los conceptos.'),
    getData<ApiRecentExam[]>(courseId, 'recent-exams?limit=10', 'No se pudieron cargar los exámenes recientes.'),
  ])
  if (mastery.status === 'rejected') throw mastery.reason
  const data = buildProgressViewData(
    mastery.value,
    recentExams.status === 'fulfilled' ? recentExams.value : [],
    graph,
  )
  if (recentExams.status === 'rejected') {
    const reason = recentExams.reason
    return { ...data, recentExamsError: reason instanceof Error ? reason.message : 'No se pudieron cargar los exámenes recientes.' }
  }
  return data
}

/** Desempeño por intento en un concepto (solo exámenes vigentes). */
export function loadConceptEvidence(
  courseId: string,
  conceptId: string,
  signal?: AbortSignal,
): Promise<ConceptEvidence[]> {
  return getData<ConceptEvidence[]>(
    courseId,
    `concepts/${encodeURIComponent(conceptId)}/evidence?limit=10`,
    'No se pudo cargar el detalle del concepto.',
    signal,
  )
}
