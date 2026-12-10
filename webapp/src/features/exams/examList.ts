import type { ExamSummary } from '../../types/exams'

/** Estado visible de un examen para el estudiante, derivado de su último intento. */
export type ExamState = 'available' | 'in_progress' | 'expired' | 'needs_review' | 'completed' | 'retired'
export type ExamGroup = 'pending' | 'completed' | 'retired'

export const EXAM_STATE_LABEL: Record<ExamState, string> = {
  available: 'Sin rendir',
  in_progress: 'En curso',
  expired: 'Intento vencido',
  needs_review: 'Falta autoevaluar',
  completed: 'Completado',
  retired: 'Retirado',
}

type StateInput = Pick<ExamSummary, 'availability' | 'lastAttempt'>

export function examState({ availability, lastAttempt }: StateInput): ExamState {
  if (availability === 'invalidated' || lastAttempt?.status === 'invalidated') return 'retired'
  switch (lastAttempt?.status) {
    case 'in_progress':
      return 'in_progress'
    case 'expired':
      return 'expired'
    case 'needs_review':
      return 'needs_review'
    case 'graded':
      return 'completed'
    default:
      return 'available'
  }
}

export function examGroup(state: ExamState): ExamGroup {
  if (state === 'completed') return 'completed'
  if (state === 'retired') return 'retired'
  return 'pending'
}

// Lo que exige acción primero: terminar un intento abierto, luego autoevaluar.
const PENDING_ORDER: Record<ExamState, number> = {
  in_progress: 0,
  needs_review: 1,
  expired: 2,
  available: 3,
  completed: 4,
  retired: 5,
}

const time = (value: string | null | undefined) => (value ? Date.parse(value) : 0)

/** Agrupa por pestaña y ordena: pendientes por urgencia, el resto del más reciente al más antiguo. */
export function groupExams(exams: ExamSummary[]): Record<ExamGroup, ExamSummary[]> {
  const groups: Record<ExamGroup, ExamSummary[]> = { pending: [], completed: [], retired: [] }
  for (const exam of exams) groups[examGroup(examState(exam))].push(exam)
  groups.pending.sort(
    (a, b) =>
      PENDING_ORDER[examState(a)] - PENDING_ORDER[examState(b)] ||
      time(b.publishedAt) - time(a.publishedAt),
  )
  groups.completed.sort(
    (a, b) => time(b.lastAttempt?.submittedAt) - time(a.lastAttempt?.submittedAt),
  )
  groups.retired.sort((a, b) => time(b.publishedAt) - time(a.publishedAt))
  return groups
}
