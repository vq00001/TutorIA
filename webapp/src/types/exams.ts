/** Tipos de examen usados por el listado, el generador, la rendición y la revisión. */
export type ExamQuestionType = 'alternatives' | 'multiple' | 'development' | 'true-false'
/** Disponibilidad del examen: se retira (invalidated) cuando se elimina una de sus fuentes. */
export type ExamAvailability = 'ready' | 'invalidated'
export type ExamKind = 'practice' | 'diagnostic'
export type ExamDifficulty = 'easy' | 'medium' | 'hard'
export type AttemptStatus = 'in_progress' | 'expired' | 'graded' | 'needs_review' | 'invalidated'

export interface AttemptSummary {
  id: string
  examId: string
  attemptNo: number
  status: AttemptStatus
  startedAt: string
  deadlineAt: string
  submittedAt: string | null
  gradedAt: string | null
  /** Redondeado a dos decimales por la API; solo existe en intentos calificados. */
  scorePercent: number | null
}

export interface ExamSummary {
  id: string
  courseId: string
  generationId: string
  title: string
  type: string
  publishedAt: string
  durationMinutes: number
  questionCount: number
  availability: ExamAvailability
  lastAttempt: AttemptSummary | null
}

export interface ExamOption {
  id: string
  text: string
}

export interface ExamQuestion {
  id: string
  type: ExamQuestionType
  /** Etiqueta del concepto evaluado; null si la pregunta no tiene concepto. */
  topic: string | null
  conceptId: string | null
  prompt: string
  maxPoints: number
  options: ExamOption[]
}

export interface ExamDefinition {
  id: string
  courseId: string
  title: string
  status: 'ready' | 'invalidated'
  durationMinutes: number
  questions: ExamQuestion[]
}

/** Respuesta en curso: ids de opciones elegidas o texto de desarrollo. */
export type DraftAnswer = string[] | string
export type DraftAnswers = Record<string, DraftAnswer>

export interface AnswerResult {
  answerId: string
  questionId: string
  selectedOptionIds: string[]
  textAnswer: string | null
  points: number | null
  feedback: string | null
  /** skipped: autoevaluación omitida; no suma al puntaje ni se puede hacer después. */
  gradeStatus: 'accepted' | 'needs_review' | 'skipped'
  gradeMethod: 'deterministic' | 'manual' | null
}

export interface ExamAttempt extends AttemptSummary {
  answers: AnswerResult[]
}

export interface QuestionSource {
  documentId: string
  title: string
}

export interface RubricCriterion {
  name: string
  description?: string
  points?: number
}

export interface ReviewedQuestion {
  questionId: string
  position: number
  type: ExamQuestionType
  prompt: string
  maxPoints: number
  conceptId: string | null
  topic: string | null
  options: ExamOption[]
  correctOptionIds: string[]
  explanation: string
  expectedAnswer: string | null
  rubric: { criteria?: RubricCriterion[] } & Record<string, unknown> | null
  sources: QuestionSource[]
  answer: AnswerResult
}

export interface AttemptReview extends AttemptSummary {
  questions: ReviewedQuestion[]
}

export interface GenerateExamInput {
  conceptIds: string[]
  questionCount: number
  kind: ExamKind
  difficulty: ExamDifficulty
  durationMinutes: number
  formats: ExamQuestionType[]
}
