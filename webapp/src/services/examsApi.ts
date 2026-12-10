import type { GraphologyExport } from '../types'
import type {
  ExamDefinition,
  ExamQuestion,
  ExamSummary,
} from '../types/exams'

import { authorizedFetch } from '../services/authApi'
import { responseError } from '../services/utils'

type ApiExamSummary = {
  id: string
  generationId: string
  title: string
  kind: 'diagnostic' | 'practice'
  status: 'ready' | 'invalidated'
  durationSeconds: number
  publishedAt: string
  questionCount: number
}

type ApiQuestion = {
  id: string
  position: number
  kind: 'alternatives' | 'multiple' | 'development' | 'true_false'
  prompt: string
  options: {
    id: string
    text: string
    position: number
  }[]
}

type ApiExam = ApiExamSummary & {
  questions: ApiQuestion[]
}

export type ExamAttempt = {
  id: string
  examId: string
  attemptNo: number
  status: 'in_progress' | 'expired' | 'graded' | 'needs_review' | 'invalidated'
  startedAt: string
  deadlineAt: string
  submittedAt: string | null
  gradedAt: string | null
  scorePercent: number | null
  answers: {
    answerId: string
    questionId: string
    selectedOptionIds: string[]
    textAnswer: string | null
    points: number | null
    feedback: string | null
    gradeStatus: string
    gradeMethod: string | null
  }[]
}

type ApiJob = {
  state: 'queued' | 'running' | 'succeeded' | 'failed'
  attempts: number
  maxAttempts: number
  deadlineAt: string
  errorCode: string | null
}

const path = (courseId: string, suffix = '') =>
  `/api/v1/courses/${encodeURIComponent(courseId)}/exams${suffix}`

async function api<T>(
  url: string,
  fallback: string,
  init?: RequestInit,
): Promise<T> {
  const response = await authorizedFetch(url, init)

  if (!response.ok) {
    throw new Error(await responseError(response, fallback))
  }

  return (await response.json()) as T
}

function asSummary(courseId: string, row: ApiExamSummary): ExamSummary {
  return {
    id: row.id,
    courseId,
    title: row.title,
    type: row.kind === 'diagnostic' ? 'Diagnóstico' : 'Práctica',
    topics: [],
    scheduledAt: row.publishedAt,
    durationMinutes: Math.round(row.durationSeconds / 60),
    questionCount: row.questionCount,
    status: row.status === 'ready' ? 'available' : 'completed',
  }
}

export async function loadCourseExams(
  courseId: string,
): Promise<ExamSummary[]> {
  const response = await api<{ data: ApiExamSummary[] }>(
    `${path(courseId)}?limit=100`,
    'No se pudieron cargar los exámenes.',
  )

  return response.data.map((row) => asSummary(courseId, row))
}

export async function loadCourseTopics(
  _courseId: string,
  graph?: GraphologyExport,
): Promise<string[]> {
  return (graph?.nodes ?? []).map((item) => {
    const [key, attrs] = Array.isArray(item)
      ? item
      : [item.key, item.attributes]

    const values = attrs ?? {}

    return String(values.label ?? values.name ?? values.title ?? key)
  })
}

export async function generatePersonalExam(
  courseId: string,
  input: {
    topics: string[]
    questionCount: number
    formats: string[]
  },
  onProgress?: (attempts: number, maxAttempts: number, state: 'queued' | 'running') => void,
): Promise<{ examId: string; attemptId: string }> {
  const response = await api<{
    data: {
      generationId: string
      jobId: string
    }
  }>(
    path(courseId),
    'No se pudo solicitar el examen.',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({
        topic: input.topics.join(', '),
        questionCount: Math.min(input.questionCount, 20),
        durationMinutes: 30,
        questionTypes: input.formats,
      }),
    },
  )

  let job = await api<{ data: ApiJob }>(
    `/api/v1/courses/${encodeURIComponent(courseId)}/jobs/${encodeURIComponent(response.data.jobId)}`,
    'No se pudo consultar la generación.',
  )
  const deadline = Date.parse(job.data.deadlineAt)
  while (job.data.state !== 'succeeded' && job.data.state !== 'failed' && Date.now() < deadline) {
    onProgress?.(job.data.attempts, job.data.maxAttempts, job.data.state)
    await new Promise((resolve) => window.setTimeout(resolve, 1200))
    job = await api<{ data: ApiJob }>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/jobs/${encodeURIComponent(response.data.jobId)}`,
      'No se pudo consultar la generación.',
    )
  }
  if (job.data.state === 'failed') throw new Error('No se pudo generar el examen. Inténtalo nuevamente.')
  if (job.data.state !== 'succeeded') throw new Error('La generación superó el plazo del servidor. Vuelve a consultar tus exámenes en un momento.')

  const exams = await api<{ data: ApiExamSummary[] }>(`${path(courseId)}?limit=100`, 'No se pudo cargar el examen generado.')
  const exam = exams.data.find((item) => item.generationId === response.data.generationId)
  if (!exam) throw new Error('La generación terminó, pero el examen aún no aparece. Actualiza la lista en unos segundos.')
  const attempt = await startExamAttempt(courseId, exam.id)
  return { examId: exam.id, attemptId: attempt.id }
}

export async function loadExamDefinition(
  courseId: string,
  examId: string,
): Promise<ExamDefinition> {
  const response = await api<{ data: ApiExam }>(
    path(courseId, `/${encodeURIComponent(examId)}`),
    'No se pudo cargar el examen.',
  )

  const row = response.data

  const questions: ExamQuestion[] = row.questions.map((q) => ({
    id: q.id,
    type: q.kind === 'true_false' ? 'true-false' : q.kind,
    topic: row.title,
    prompt: q.prompt,
    options: q.options
      .sort((a, b) => a.position - b.position)
      .map((option) => option.text),
    optionIds: [...q.options].sort((a, b) => a.position - b.position).map((option) => option.id),
  }))

  return {
    id: row.id,
    courseId,
    title: row.title,
    durationMinutes: Math.round(row.durationSeconds / 60),
    questions,
  }
}

export async function loadExamAttempt(
  courseId: string,
  examId: string,
  attemptId: string,
): Promise<ExamAttempt> {
  const response = await api<{ data: ExamAttempt }>(
    path(courseId, `/${encodeURIComponent(examId)}/attempts/${encodeURIComponent(attemptId)}`),
    'No se pudo cargar el intento.',
  )
  return response.data
}

export async function startExamAttempt(
  courseId: string,
  examId: string,
): Promise<ExamAttempt> {
  const response = await api<{ data: ExamAttempt }>(
    path(courseId, `/${encodeURIComponent(examId)}/attempts`),
    'No se pudo iniciar el intento.',
    {
      method: 'POST',
    },
  )

  return response.data
}

export async function submitExam(
  courseId: string,
  examId: string,
  attemptId: string,
  questions: ExamQuestion[],
  answers: Record<string, number[] | string>,
) {
  const payload = Object.entries(answers).map(([questionId, answer]) => ({
    questionId,
    selectedOptionIds: Array.isArray(answer)
      ? answer
        .map(
          (index) =>
            questions.find((q) => q.id === questionId)?.optionIds?.[index],
        )
        .filter((x): x is string => Boolean(x))
      : [],
    textAnswer: typeof answer === 'string' ? answer : null,
  }))

  const response = await api<{ data: ExamAttempt }>(
    path(
      courseId,
      `/${encodeURIComponent(examId)}/attempts/${encodeURIComponent(attemptId)}/submissions`,
    ),
    'No se pudo entregar el examen.',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ answers: payload }),
    },
  )

  return response.data
}
