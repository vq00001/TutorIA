/**
 * Seguimiento de exámenes en generación, independiente de la pantalla que los pidió:
 * sigue consultando aunque el estudiante cambie de página y, guardado en localStorage,
 * se retoma tras recargar. La UI se entera por eventos (toasts y tarjeta en la lista).
 */
import { waitForExamGeneration, type ExamGenerationRequest } from './examsApi'

export interface PendingExamGeneration extends ExamGenerationRequest {
  courseId: string
  requestedAt: number
  /** Nadie la espera en pantalla: el resultado se avisa con un toast. */
  background: boolean
}

export type ExamGenerationEvent =
  | { type: 'started' | 'background'; generation: PendingExamGeneration }
  | { type: 'succeeded'; generation: PendingExamGeneration; examId: string }
  | { type: 'failed'; generation: PendingExamGeneration; message: string }

type Waiter = typeof waitForExamGeneration

const STORAGE_KEY = 'tutoria-exam-generations'
/** Igual al plazo del trabajo en el backend: pasado eso ya no hay nada que esperar. */
const MAX_AGE_MS = 15 * 60 * 1000

const running = new Map<string, Promise<{ examId: string }>>()
const listeners = new Set<(event: ExamGenerationEvent) => void>()

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

const isPending = (value: unknown): value is PendingExamGeneration => {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return ['courseId', 'generationId', 'jobId'].every((key) => typeof item[key] === 'string')
    && typeof item.requestedAt === 'number' && typeof item.background === 'boolean'
}

function readStored(now = Date.now()): PendingExamGeneration[] {
  try {
    const parsed: unknown = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter(isPending).filter((item) => now - item.requestedAt < MAX_AGE_MS)
      : []
  } catch {
    return []
  }
}

function writeStored(items: PendingExamGeneration[]) {
  try {
    if (items.length) storage()?.setItem(STORAGE_KEY, JSON.stringify(items))
    else storage()?.removeItem(STORAGE_KEY)
  } catch {
    // Sin almacenamiento: el seguimiento sigue en memoria mientras la página esté abierta.
  }
}

function emit(event: ExamGenerationEvent) {
  listeners.forEach((listener) => listener(event))
}

/** Generaciones aún en curso, opcionalmente de un curso. */
export function pendingExamGenerations(courseId?: string): PendingExamGeneration[] {
  return readStored().filter((item) => !courseId || item.courseId === courseId)
}

export function subscribeExamGenerations(listener: (event: ExamGenerationEvent) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Sigue una generación hasta que termine; repetir la llamada devuelve el mismo seguimiento. */
export function trackExamGeneration(
  generation: PendingExamGeneration,
  wait: Waiter = waitForExamGeneration,
): Promise<{ examId: string }> {
  const existing = running.get(generation.jobId)
  if (existing) return existing
  writeStored([...readStored().filter((item) => item.jobId !== generation.jobId), generation])
  emit({ type: 'started', generation })

  // El evento final lleva la versión guardada: refleja si se pasó a segundo plano.
  const settle = () => {
    const latest = readStored().find((item) => item.jobId === generation.jobId) ?? generation
    writeStored(readStored().filter((item) => item.jobId !== generation.jobId))
    running.delete(generation.jobId)
    return latest
  }
  const promise = wait(generation.courseId, generation, { requestedAt: generation.requestedAt }).then(
    (result) => {
      emit({ type: 'succeeded', generation: settle(), examId: result.examId })
      return result
    },
    (cause: unknown) => {
      const message = cause instanceof Error ? cause.message : 'No se pudo generar el examen.'
      emit({ type: 'failed', generation: settle(), message })
      throw cause
    },
  )
  running.set(generation.jobId, promise)
  return promise
}

/** El estudiante dejó de esperar en pantalla: desde ahora se avisa con toasts. */
export function sendExamGenerationToBackground(jobId: string) {
  const items = readStored()
  const generation = items.find((item) => item.jobId === jobId)
  if (!generation || generation.background) return
  const updated = { ...generation, background: true }
  writeStored(items.map((item) => (item.jobId === jobId ? updated : item)))
  emit({ type: 'background', generation: updated })
}

/** Retoma las generaciones guardadas (p. ej. tras recargar), siempre en segundo plano. */
export function resumeExamGenerations(wait: Waiter = waitForExamGeneration) {
  for (const generation of readStored()) {
    if (running.has(generation.jobId)) continue
    // El resultado se informa por eventos; aquí no queda nadie esperando la promesa.
    trackExamGeneration({ ...generation, background: true }, wait).catch(() => undefined)
  }
}
