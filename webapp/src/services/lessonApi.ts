import { authorizedFetch } from './authApi'
import { responseError } from './utils'

export type NodeOrigin = 'course' | 'personal'

interface LessonMaterial {
  id: string
  title: string
  content: { content_markdown: string; source_mode: 'course_context' | 'general_knowledge' }
}

interface LessonResponse { data: LessonMaterial }
interface AcceptedLessonResponse { data: { generationId: string; jobId: string } }
interface LessonJobResponse { data: { state: 'queued' | 'running' | 'succeeded' | 'failed'; errorCode: string | null } }

const DEADLINE = 15 * 60_000
const inFlightLessons = new Map<string, Promise<LessonMaterial>>()

export function requestLesson(courseId: string, nodeId: string, origin: NodeOrigin): Promise<LessonMaterial> {
  const key = `${courseId}:${nodeId}:${origin}`
  const existing = inFlightLessons.get(key)
  if (existing) return existing

  const request = requestLessonOnce(courseId, nodeId, origin)
  inFlightLessons.set(key, request)
  void request.finally(() => {
    if (inFlightLessons.get(key) === request) inFlightLessons.delete(key)
  }).catch(() => undefined)
  return request
}

async function requestLessonOnce(courseId: string, nodeId: string, origin: NodeOrigin): Promise<LessonMaterial> {
  const path = `/api/v1/courses/${encodeURIComponent(courseId)}/lessons`
  const response = await authorizedFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nodeId, origin }),
  })
  if (response.status === 200) return readLesson(response)
  if (response.status !== 202) throw new Error(await responseError(response, 'No se pudo generar la lección.'))

  const accepted = await response.json() as AcceptedLessonResponse
  if (!accepted.data?.generationId || !accepted.data?.jobId) throw new Error('La generación devolvió una respuesta inválida.')
  const deadline = Date.now() + DEADLINE
  while (Date.now() < deadline) {
    const jobResponse = await authorizedFetch(`/api/v1/courses/${encodeURIComponent(courseId)}/jobs/${encodeURIComponent(accepted.data.jobId)}`)
    if (!jobResponse.ok) throw new Error(await responseError(jobResponse, 'No se pudo consultar la generación.'))
    const job = await jobResponse.json() as LessonJobResponse
    if (job.data.state === 'failed') throw new Error(job.data.errorCode ? `Falló la generación (${job.data.errorCode}).` : 'No se pudo generar la lección.')
    if (job.data.state === 'succeeded') {
      const result = await authorizedFetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nodeId, origin }),
      })
      if (!result.ok) throw new Error(await responseError(result, 'La lección terminó, pero no se pudo recuperar.'))
      return readLesson(result)
    }
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  throw new Error('La generación de la lección tardó demasiado.')
}

async function readLesson(response: Response): Promise<LessonMaterial> {
  const result = await response.json() as LessonResponse
  if (typeof result.data?.content?.content_markdown !== 'string') throw new Error('La lección recibida tiene un formato inválido.')
  return result.data
}
