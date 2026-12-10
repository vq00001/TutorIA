/** Lógica pura de la revisión post-entrega. */
import type { AttemptReview, ReviewedQuestion, RubricCriterion } from '../../types/exams'

export type AnswerOutcome = 'correct' | 'incorrect' | 'partial' | 'unanswered' | 'pending'

/** Resultado de una pregunta según su nota, no según el color de la UI. */
export function answerOutcome(question: ReviewedQuestion): AnswerOutcome {
  const { answer } = question
  if (answer.gradeStatus === 'needs_review') return 'pending'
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
