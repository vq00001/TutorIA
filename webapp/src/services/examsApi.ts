import type {
  AnswerResult,
  AttemptReview,
  AttemptSummary,
  DraftAnswers,
  ExamAttempt,
  ExamDefinition,
  ExamQuestionType,
  ExamSummary,
  GenerateExamInput,
  ReviewedQuestion,
} from '../types/exams'

import { authorizedFetch } from '../services/authApi'

type ApiQuestionKind = 'alternatives' | 'multiple' | 'development' | 'true_false'

type ApiExamSummary = {
  id: string
  generationId: string
  title: string
  kind: 'diagnostic' | 'practice'
  status: 'ready' | 'invalidated'
  durationSeconds: number
  publishedAt: string
  questionCount: number
  lastAttempt: AttemptSummary | null
}

type ApiOption = { id: string; text: string; position: number }

type ApiQuestion = {
  id: string
  position: number
  kind: ApiQuestionKind
  prompt: string
  maxPoints: number
  conceptId: string | null
  conceptLabel: string | null
  options: ApiOption[]
}

type ApiExam = ApiExamSummary & { questions: ApiQuestion[] }

type ApiReviewedQuestion = Omit<ApiQuestion, 'id'> & {
  questionId: string
  correctOptionIds: string[]
  explanation: string
  expectedAnswer: string | null
  rubric: ReviewedQuestion['rubric']
  sources: ReviewedQuestion['sources']
  answer: AnswerResult
}

type JobState = 'queued' | 'running' | 'succeeded' | 'failed'

const GENERATION_ERRORS: Record<string, string> = {
  EXAM_INVALID_RESPONSE:
    'El modelo no logró escribir preguntas válidas. Prueba con menos preguntas o menos tipos.',
  EXAM_PROVIDER_UNAVAILABLE:
    'El modelo de IA no respondió a tiempo. Inténtalo nuevamente en unos minutos.',
  EXAM_CONCEPTS_UNAVAILABLE:
    'Alguno de los conceptos elegidos ya no existe. Actualiza la página y vuelve a elegirlos.',
  EXAM_SOURCES_CHANGED:
    'Los documentos del curso cambiaron durante la generación. Inténtalo nuevamente.',
}

/** Mensaje para el estudiante según el código con que falló la generación. */
export function generationErrorMessage(code: string | null | undefined): string {
  return (code && GENERATION_ERRORS[code]) || 'No se pudo generar el examen. Inténtalo nuevamente.'
}

/** Error de la API con su código estable (p. ej. ATTEMPT_EXPIRED). */
export class ExamApiError extends Error {
  readonly status: number
  readonly code: string | null

  constructor(message: string, status: number, code: string | null) {
    super(message)
    this.name = 'ExamApiError'
    this.status = status
    this.code = code
  }
}

const POLL_INTERVAL_MS = 1500
/** Igual al plazo que el backend asigna al trabajo de generación. */
const GENERATION_TIMEOUT_MS = 15 * 60 * 1000

const coursePath = (courseId: string) => `/api/v1/courses/${encodeURIComponent(courseId)}`
const path = (courseId: string, suffix = '') => `${coursePath(courseId)}/exams${suffix}`
const examPath = (courseId: string, examId: string, suffix = '') =>
  path(courseId, `/${encodeURIComponent(examId)}${suffix}`)
const attemptPath = (courseId: string, examId: string, attemptId: string, suffix = '') =>
  examPath(courseId, examId, `/attempts/${encodeURIComponent(attemptId)}${suffix}`)

async function api<T>(url: string, fallback: string, init?: RequestInit): Promise<T> {
  const response = await authorizedFetch(url, init)
  if (!response.ok) {
    let code: string | null = null
    let message = `${fallback} (${response.status})`
    try {
      const body = (await response.json()) as { error?: unknown; message?: unknown }
      if (typeof body.error === 'string') code = body.error
      if (typeof body.message === 'string') message = body.message
    } catch {
      // Respuesta sin JSON: se conserva el mensaje genérico.
    }
    throw new ExamApiError(message, response.status, code)
  }
  return (await response.json()) as T
}

const fromApiKind = (kind: ApiQuestionKind): ExamQuestionType =>
  kind === 'true_false' ? 'true-false' : kind
const byPosition = (options: ApiOption[]) =>
  [...options].sort((a, b) => a.position - b.position).map(({ id, text }) => ({ id, text }))

function asSummary(courseId: string, row: ApiExamSummary): ExamSummary {
  return {
    id: row.id,
    courseId,
    generationId: row.generationId,
    title: row.title,
    type: row.kind === 'diagnostic' ? 'Diagnóstico' : 'Práctica',
    publishedAt: row.publishedAt,
    durationMinutes: Math.round(row.durationSeconds / 60),
    questionCount: row.questionCount,
    availability: row.status,
    lastAttempt: row.lastAttempt,
  }
}

export async function loadCourseExams(courseId: string, signal?: AbortSignal): Promise<ExamSummary[]> {
  const response = await api<{ data: ApiExamSummary[] }>(
    `${path(courseId)}?limit=100`,
    'No se pudieron cargar los exámenes.',
    { signal },
  )
  return response.data.map((row) => asSummary(courseId, row))
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer)
        reject(signal.reason)
      },
      { once: true },
    )
  })

export interface ExamGenerationRequest {
  generationId: string
  jobId: string
}

/** Solicita un examen; la misma idempotencyKey reutiliza la solicitud si se reintenta. */
export async function requestExamGeneration(
  courseId: string,
  input: GenerateExamInput,
  { idempotencyKey, signal }: { idempotencyKey: string; signal?: AbortSignal },
): Promise<ExamGenerationRequest> {
  const response = await api<{ data: ExamGenerationRequest }>(
    path(courseId),
    'No se pudo solicitar el examen.',
    {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({
        conceptIds: input.conceptIds,
        questionCount: input.questionCount,
        kind: input.kind,
        difficulty: input.difficulty,
        durationMinutes: input.durationMinutes,
        questionTypes: input.formats,
      }),
    },
  )
  return { generationId: response.data.generationId, jobId: response.data.jobId }
}

/** Espera a que el worker publique el examen solicitado (hasta el plazo del backend). */
export async function waitForExamGeneration(
  courseId: string,
  { generationId, jobId }: ExamGenerationRequest,
  { signal, requestedAt = Date.now() }: { signal?: AbortSignal; requestedAt?: number } = {},
): Promise<{ examId: string }> {
  const jobUrl = `${coursePath(courseId)}/jobs/${encodeURIComponent(jobId)}`
  const deadline = requestedAt + GENERATION_TIMEOUT_MS
  for (;;) {
    const job = await api<{ data: { state: JobState; errorCode?: string | null } }>(
      jobUrl,
      'No se pudo consultar la generación.',
      { signal },
    )
    if (job.data.state === 'failed') {
      throw new Error(generationErrorMessage(job.data.errorCode))
    }
    if (job.data.state === 'succeeded') break
    if (Date.now() >= deadline) {
      throw new Error(
        'La generación está tardando más de lo esperado. Revisa tus exámenes en un momento.',
      )
    }
    await wait(POLL_INTERVAL_MS, signal)
  }

  const exams = await loadCourseExams(courseId, signal)
  const exam = exams.find((item) => item.generationId === generationId)
  if (!exam) {
    throw new Error('La generación terminó, pero el examen aún no aparece. Actualiza la lista.')
  }
  return { examId: exam.id }
}

/** Solicita un examen y espera a que el worker lo publique. */
export async function generatePersonalExam(
  courseId: string,
  input: GenerateExamInput,
  options: { idempotencyKey: string; signal?: AbortSignal },
): Promise<{ examId: string }> {
  const request = await requestExamGeneration(courseId, input, options)
  return waitForExamGeneration(courseId, request, { signal: options.signal })
}

export async function loadExamDefinition(
  courseId: string,
  examId: string,
  signal?: AbortSignal,
): Promise<ExamDefinition> {
  const { data } = await api<{ data: ApiExam }>(
    examPath(courseId, examId),
    'No se pudo cargar el examen.',
    { signal },
  )
  return {
    id: data.id,
    courseId,
    title: data.title,
    status: data.status,
    durationMinutes: Math.round(data.durationSeconds / 60),
    questions: [...data.questions]
      .sort((a, b) => a.position - b.position)
      .map((question) => ({
        id: question.id,
        type: fromApiKind(question.kind),
        topic: question.conceptLabel,
        conceptId: question.conceptId,
        prompt: question.prompt,
        maxPoints: question.maxPoints,
        options: byPosition(question.options),
      })),
  }
}

/** Inicia un intento o recupera el que sigue abierto. */
export async function startExamAttempt(courseId: string, examId: string): Promise<ExamAttempt> {
  const response = await api<{ data: ExamAttempt }>(
    examPath(courseId, examId, '/attempts'),
    'No se pudo iniciar el intento.',
    { method: 'POST' },
  )
  return response.data
}

export async function loadExamAttempt(
  courseId: string,
  examId: string,
  attemptId: string,
  signal?: AbortSignal,
): Promise<ExamAttempt> {
  const response = await api<{ data: ExamAttempt }>(
    attemptPath(courseId, examId, attemptId),
    'No se pudo cargar el intento.',
    { signal },
  )
  return response.data
}

export async function submitExam(
  courseId: string,
  examId: string,
  attemptId: string,
  answers: DraftAnswers,
): Promise<ExamAttempt> {
  const payload = Object.entries(answers).map(([questionId, answer]) => ({
    questionId,
    selectedOptionIds: Array.isArray(answer) ? answer : [],
    textAnswer: typeof answer === 'string' ? answer : null,
  }))
  const response = await api<{ data: ExamAttempt }>(
    attemptPath(courseId, examId, attemptId, '/submissions'),
    'No se pudo entregar el examen.',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers: payload }),
    },
  )
  return response.data
}

/** Soluciones, explicaciones y fuentes; solo existe para intentos entregados. */
export async function loadAttemptReview(
  courseId: string,
  examId: string,
  attemptId: string,
  signal?: AbortSignal,
): Promise<AttemptReview> {
  const { data } = await api<{
    data: AttemptSummary & { questions: ApiReviewedQuestion[] }
  }>(attemptPath(courseId, examId, attemptId, '/review'), 'No se pudo cargar la revisión.', {
    signal,
  })
  return {
    ...data,
    questions: data.questions.map(({ kind, conceptLabel, options, ...question }) => ({
      ...question,
      type: fromApiKind(kind),
      topic: conceptLabel,
      options: byPosition(options),
    })),
  }
}

/** Autoevaluación de una respuesta de desarrollo. */
/** Cierra el intento sin autoevaluar el desarrollo pendiente. Es definitivo. */
export async function skipSelfAssessment(
  courseId: string,
  examId: string,
  attemptId: string,
): Promise<ExamAttempt> {
  const response = await api<{ data: ExamAttempt }>(
    attemptPath(courseId, examId, attemptId, '/review/skip'),
    'No se pudieron mostrar los resultados.',
    { method: 'POST' },
  )
  return response.data
}

export async function selfAssessAnswer(
  courseId: string,
  examId: string,
  attemptId: string,
  answerId: string,
  input: { points: number; feedback: string },
): Promise<ExamAttempt> {
  const response = await api<{ data: ExamAttempt }>(
    attemptPath(courseId, examId, attemptId, `/answers/${encodeURIComponent(answerId)}/review`),
    'No se pudo guardar la autoevaluación.',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  )
  return response.data
}
