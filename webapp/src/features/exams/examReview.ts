/** Lógica pura de la revisión post-entrega. */
import type { AttemptReview, ReviewedQuestion, RubricCriterion } from '../../types/exams'

export type AnswerOutcome =
  | 'correct'
  | 'incorrect'
  | 'partial'
  | 'unanswered'
  | 'pending'
  | 'skipped'

/** Resultado de una pregunta según su nota, no según el color de la UI. */
export function answerOutcome(question: ReviewedQuestion): AnswerOutcome {
  const { answer } = question
  if (answer.gradeStatus === 'needs_review') return 'pending'
  if (answer.gradeStatus === 'skipped') return 'skipped'
  const unanswered =
    question.type === 'development'
      ? !answer.textAnswer?.trim()
      : answer.selectedOptionIds.length === 0
  if (unanswered) return 'unanswered'
  const points = answer.points ?? 0
  if (points >= question.maxPoints) return 'correct'
  if (points <= 0) return 'incorrect'
  return 'partial'
}

export const pendingSelfAssessments = (review: AttemptReview) =>
  review.questions.filter((question) => question.answer.gradeStatus === 'needs_review').length

export const skippedSelfAssessments = (review: AttemptReview) =>
  review.questions.filter((question) => question.answer.gradeStatus === 'skipped').length

/**
 * Qué pasa al omitir la autoevaluación: con preguntas autocorregidas el puntaje sale solo
 * de ellas; si todo es desarrollo, el intento queda sin puntaje y sin aporte al progreso.
 */
export type SkipImpact = 'auto_graded_only' | 'no_score'

export const skipImpact = (review: AttemptReview): SkipImpact =>
  review.questions.some((question) => question.type !== 'development')
    ? 'auto_graded_only'
    : 'no_score'

export const SKIP_WARNING: Record<SkipImpact, string> = {
  auto_graded_only:
    'Tu puntaje se calculará solo con las preguntas de corrección automática. No podrás autoevaluar el desarrollo después.',
  no_score:
    'Todas las preguntas son de desarrollo: este intento quedará sin puntaje y no contará para tu progreso. No podrás autoevaluarlo después.',
}

/** Puntos obtenidos y posibles, sin contar las preguntas cuya autoevaluación se omitió. */
export function scoredPoints(review: AttemptReview): { earned: number; total: number } {
  const scored = review.questions.filter((question) => question.answer.gradeStatus !== 'skipped')
  return {
    earned: scored.reduce((sum, question) => sum + (question.answer.points ?? 0), 0),
    total: scored.reduce((sum, question) => sum + question.maxPoints, 0),
  }
}

/** Criterios legibles de una rúbrica generada; ignora entradas mal formadas. */
export function rubricCriteria(rubric: ReviewedQuestion['rubric']): RubricCriterion[] {
  // La rúbrica viene del LLM: se valida campo a campo en lugar de confiar en el tipo.
  const criteria: unknown = rubric?.criteria
  if (!Array.isArray(criteria)) return []
  return criteria.flatMap((item: unknown): RubricCriterion[] => {
    if (!item || typeof item !== 'object') return []
    const { name, description, points, maxPoints } = item as Record<string, unknown>
    if (typeof name !== 'string' || !name.trim()) return []
    const value = typeof points === 'number' ? points : typeof maxPoints === 'number' ? maxPoints : undefined
    return [
      {
        name,
        description: typeof description === 'string' ? description : undefined,
        points: value,
      },
    ]
  })
}
